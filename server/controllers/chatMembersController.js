const pool = require('../db');

/**
 * Returns the requester's effective role in a chat:
 * 'owner' | 'admin' | 'member' | null (not a member / inactive)
 */
async function getRequesterRole(chatId, userId) {
  const result = await pool.query(
    `SELECT cm.role, c.created_by
     FROM chat_members cm
     JOIN chats c ON c.id = cm.chat_id
     WHERE cm.chat_id = $1 AND cm.user_id = $2 AND cm.is_active = TRUE`,
    [chatId, userId]
  );
  if (result.rows.length === 0) return null;
  const { role, created_by } = result.rows[0];
  return created_by === userId ? 'owner' : role;
}

// GET /api/chats/:id/members
const getChatMembers = async (req, res) => {
  const chatId = parseInt(req.params.id, 10);
  const userId = req.user.id;

  try {
    const myRole = await getRequesterRole(chatId, userId);
    if (!myRole) {
      return res.status(403).json({ success: false, error: 'Not a member of this chat' });
    }

    const chatResult = await pool.query(
      'SELECT id, name, created_by, is_dm, is_self_chat FROM chats WHERE id = $1',
      [chatId]
    );
    if (chatResult.rows.length === 0) {
      return res.status(404).json({ success: false, error: 'Chat not found' });
    }
    const chat = chatResult.rows[0];

    const membersResult = await pool.query(
      `SELECT u.id, u.full_name, u.username, u.avatar_url,
              cm.role AS member_role, cm.is_chat_muted, cm.joined_at
       FROM chat_members cm
       JOIN users u ON u.id = cm.user_id
       WHERE cm.chat_id = $1 AND cm.is_active = TRUE
       ORDER BY cm.joined_at ASC`,
      [chatId]
    );

    const members = membersResult.rows.map(m => ({
      id:            m.id,
      full_name:     m.full_name,
      username:      m.username,
      avatar_url:    m.avatar_url,
      is_chat_muted: m.is_chat_muted,
      joined_at:     m.joined_at,
      // Derive display role: owner > admin > member
      role: m.id === chat.created_by ? 'owner' : m.member_role,
    }));

    return res.json({
      success: true,
      data: {
        chat:    { id: chat.id, name: chat.name, created_by: chat.created_by },
        members,
        my_role: myRole,
      },
    });
  } catch (err) {
    console.error('getChatMembers error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

// DELETE /api/chats/:id/members/:userId  — kick
const kickMember = async (req, res) => {
  const chatId      = parseInt(req.params.id, 10);
  const targetId    = parseInt(req.params.userId, 10);
  const requesterId = req.user.id;

  if (targetId === requesterId) {
    return res.status(400).json({ success: false, error: 'Use leave chat to remove yourself' });
  }

  try {
    const requesterRole = await getRequesterRole(chatId, requesterId);
    if (!requesterRole) {
      return res.status(403).json({ success: false, error: 'Not a member of this chat' });
    }
    if (requesterRole === 'member') {
      return res.status(403).json({ success: false, error: 'Insufficient permissions' });
    }

    // Resolve target's effective role
    const targetResult = await pool.query(
      `SELECT cm.role, c.created_by
       FROM chat_members cm
       JOIN chats c ON c.id = cm.chat_id
       WHERE cm.chat_id = $1 AND cm.user_id = $2 AND cm.is_active = TRUE`,
      [chatId, targetId]
    );
    if (targetResult.rows.length === 0) {
      return res.status(404).json({ success: false, error: 'Member not found' });
    }
    const { role: targetRole, created_by } = targetResult.rows[0];
    const effectiveTargetRole = targetId === created_by ? 'owner' : targetRole;

    // Admins can only kick regular members, not the owner or other admins
    if (requesterRole === 'admin' && effectiveTargetRole !== 'member') {
      return res.status(403).json({ success: false, error: 'Admins can only kick regular members' });
    }

    await pool.query(
      'DELETE FROM chat_members WHERE chat_id = $1 AND user_id = $2',
      [chatId, targetId]
    );

    const io = req.app.get('io');
    if (io) {
      io.to(`chat_${chatId}`).emit('member_kicked', { chatId, userId: targetId });
      io.to(`user_${targetId}`).emit('member_kicked', { chatId, userId: targetId });
    }

    return res.json({ success: true });
  } catch (err) {
    console.error('kickMember error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

// PATCH /api/chats/:id/members/:userId/role  — promote / demote
const updateMemberRole = async (req, res) => {
  const chatId      = parseInt(req.params.id, 10);
  const targetId    = parseInt(req.params.userId, 10);
  const requesterId = req.user.id;
  const { role }    = req.body;

  if (!['admin', 'member'].includes(role)) {
    return res.status(400).json({ success: false, error: 'Role must be "admin" or "member"' });
  }

  try {
    const requesterRole = await getRequesterRole(chatId, requesterId);
    if (requesterRole !== 'owner') {
      return res.status(403).json({ success: false, error: 'Only the chat owner can change roles' });
    }

    // Prevent editing the owner's own chat_members row
    const chatResult = await pool.query('SELECT created_by FROM chats WHERE id = $1', [chatId]);
    if (chatResult.rows[0]?.created_by === targetId) {
      return res.status(400).json({ success: false, error: "Cannot change the owner's role" });
    }

    const result = await pool.query(
      `UPDATE chat_members SET role = $1
       WHERE chat_id = $2 AND user_id = $3 AND is_active = TRUE
       RETURNING user_id`,
      [role, chatId, targetId]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ success: false, error: 'Member not found' });
    }

    const io = req.app.get('io');
    if (io) {
      io.to(`chat_${chatId}`).emit('member_role_updated', { chatId, userId: targetId, role });
    }

    return res.json({ success: true, data: { userId: targetId, role } });
  } catch (err) {
    console.error('updateMemberRole error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

// PATCH /api/chats/:id/members/:userId/mute  — toggle per-chat mute
const toggleChatMute = async (req, res) => {
  const chatId      = parseInt(req.params.id, 10);
  const targetId    = parseInt(req.params.userId, 10);
  const requesterId = req.user.id;

  try {
    const requesterRole = await getRequesterRole(chatId, requesterId);
    if (!requesterRole || requesterRole === 'member') {
      return res.status(403).json({ success: false, error: 'Insufficient permissions' });
    }

    const targetResult = await pool.query(
      `SELECT cm.role, cm.is_chat_muted, c.created_by
       FROM chat_members cm
       JOIN chats c ON c.id = cm.chat_id
       WHERE cm.chat_id = $1 AND cm.user_id = $2 AND cm.is_active = TRUE`,
      [chatId, targetId]
    );
    if (targetResult.rows.length === 0) {
      return res.status(404).json({ success: false, error: 'Member not found' });
    }
    const { role: targetRole, is_chat_muted, created_by } = targetResult.rows[0];
    const effectiveTargetRole = targetId === created_by ? 'owner' : targetRole;

    // Admins can only mute regular members
    if (requesterRole === 'admin' && effectiveTargetRole !== 'member') {
      return res.status(403).json({ success: false, error: 'Admins can only mute regular members' });
    }

    const newMuted = !is_chat_muted;
    await pool.query(
      'UPDATE chat_members SET is_chat_muted = $1 WHERE chat_id = $2 AND user_id = $3',
      [newMuted, chatId, targetId]
    );

    const io = req.app.get('io');
    if (io) {
      io.to(`user_${targetId}`).emit('chat_mute_updated', { chatId, is_muted: newMuted });
    }

    return res.json({ success: true, data: { userId: targetId, is_chat_muted: newMuted } });
  } catch (err) {
    console.error('toggleChatMute error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

// POST /api/chats/:id/mute  — self-service notification mute
// Body: { minutes: 30 | 60 | 480 | 1440 | -1 (permanent) | 0 (unmute) }
const muteChat = async (req, res) => {
  const chatId    = parseInt(req.params.id, 10);
  const userId    = req.user.id;
  const { minutes } = req.body;

  if (minutes === undefined) {
    return res.status(400).json({ success: false, error: 'minutes is required' });
  }

  try {
    const memberCheck = await pool.query(
      'SELECT id FROM chat_members WHERE chat_id = $1 AND user_id = $2 AND is_active = TRUE',
      [chatId, userId]
    );
    if (!memberCheck.rows.length) {
      return res.status(403).json({ success: false, error: 'Not a member of this chat' });
    }

    let muteUntil = null;
    if (Number(minutes) === -1) {
      muteUntil = '2099-01-01T00:00:00Z'; // permanent sentinel
    } else if (Number(minutes) > 0) {
      muteUntil = new Date(Date.now() + Number(minutes) * 60 * 1000).toISOString();
    }
    // minutes === 0 → unmute (muteUntil stays null)

    await pool.query(
      'UPDATE chat_members SET muted_until = $1 WHERE chat_id = $2 AND user_id = $3',
      [muteUntil, chatId, userId]
    );

    const io = req.app.get('io');
    if (io) {
      io.to(`user_${userId}`).emit('chat_mute_until_updated', { chatId, muted_until: muteUntil });
    }

    return res.json({ success: true, data: { muted_until: muteUntil } });
  } catch (err) {
    console.error('muteChat error:', err);
    return res.status(500).json({ success: false, error: 'Server error' });
  }
};

module.exports = { getChatMembers, kickMember, updateMemberRole, toggleChatMute, muteChat };
