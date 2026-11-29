const pool = require('../db')

async function getPollData(pollId, userId) {
  const { rows: pollRows } = await pool.query(
    `SELECT id, chat_id, question, is_anonymous, multiple_choice, created_at FROM polls WHERE id = $1`,
    [pollId]
  )
  if (!pollRows.length) return null
  const poll = pollRows[0]

  const { rows: options } = await pool.query(
    `SELECT po.id, po.text, po.order_num, COUNT(pv.id)::int AS vote_count
     FROM poll_options po
     LEFT JOIN poll_votes pv ON pv.option_id = po.id
     WHERE po.poll_id = $1
     GROUP BY po.id ORDER BY po.order_num, po.id`,
    [pollId]
  )

  const { rows: myVotes } = await pool.query(
    `SELECT option_id FROM poll_votes WHERE poll_id = $1 AND user_id = $2`,
    [pollId, userId]
  )
  const myVotedSet = new Set(myVotes.map(r => r.option_id))

  let votersByOption = {}
  if (!poll.is_anonymous) {
    const { rows: voters } = await pool.query(
      `SELECT pv.option_id, u.id, u.full_name, u.avatar_url
       FROM poll_votes pv JOIN users u ON u.id = pv.user_id
       WHERE pv.poll_id = $1`,
      [pollId]
    )
    for (const v of voters) {
      if (!votersByOption[v.option_id]) votersByOption[v.option_id] = []
      votersByOption[v.option_id].push({ id: v.id, full_name: v.full_name, avatar_url: v.avatar_url })
    }
  }

  return {
    ...poll,
    options: options.map(o => ({
      id: o.id,
      text: o.text,
      vote_count: o.vote_count,
      voted: myVotedSet.has(o.id),
      voters: poll.is_anonymous ? [] : (votersByOption[o.id] || []),
    })),
    my_votes: [...myVotedSet],
  }
}

const createPoll = async (req, res) => {
  const { chat_id, channel_id, question, options, is_anonymous = false, multiple_choice = false } = req.body

  if (!chat_id && !channel_id) return res.status(400).json({ success: false, error: 'chat_id or channel_id is required' })
  if (!question?.trim()) return res.status(400).json({ success: false, error: 'Question is required' })
  if (!Array.isArray(options) || options.length < 2)
    return res.status(400).json({ success: false, error: 'At least 2 options required' })
  if (options.length > 10)
    return res.status(400).json({ success: false, error: 'Maximum 10 options allowed' })

  const filtered = options.map(o => (o || '').trim()).filter(Boolean)
  if (filtered.length < 2)
    return res.status(400).json({ success: false, error: 'At least 2 non-empty options required' })

  try {
    if (channel_id) {
      // Channel poll — only the channel owner can post
      const { rows: chRows } = await pool.query(
        'SELECT id FROM channels WHERE id = $1 AND created_by = $2',
        [channel_id, req.user.id]
      )
      if (!chRows.length) return res.status(403).json({ success: false, error: 'Only the channel owner can create polls' })
    } else {
      const { rows: memberRows } = await pool.query(
        'SELECT id FROM chat_members WHERE chat_id = $1 AND user_id = $2 AND is_active = TRUE',
        [chat_id, req.user.id]
      )
      if (!memberRows.length) return res.status(403).json({ success: false, error: 'Not a member of this chat' })
    }

    const client = await pool.connect()
    let resultData
    try {
      await client.query('BEGIN')

      const { rows: [poll] } = await client.query(
        `INSERT INTO polls (chat_id, channel_id, creator_id, question, is_anonymous, multiple_choice)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
        [chat_id || null, channel_id || null, req.user.id, question.trim(), is_anonymous, multiple_choice]
      )

      for (let i = 0; i < filtered.length; i++) {
        await client.query(
          `INSERT INTO poll_options (poll_id, text, order_num) VALUES ($1, $2, $3)`,
          [poll.id, filtered[i], i]
        )
      }

      if (channel_id) {
        // Create a channel post
        const { rows: postRows } = await client.query(
          `WITH ins AS (
             INSERT INTO channel_posts (channel_id, author_id, poll_id)
             VALUES ($1, $2, $3) RETURNING *
           )
           SELECT ins.*, u.full_name AS author_name, u.avatar_url AS author_avatar
           FROM ins JOIN users u ON u.id = ins.author_id`,
          [channel_id, req.user.id, poll.id]
        )
        await client.query('COMMIT')
        const pollData = await getPollData(poll.id, req.user.id)
        resultData = { ...postRows[0], poll_id: poll.id, poll: pollData, reactions: [] }
      } else {
        // Create a chat message
        const { rows: insRows } = await client.query(
          `WITH ins AS (
             INSERT INTO messages (chat_id, sender_id, poll_id)
             VALUES ($1, $2, $3) RETURNING *
           )
           SELECT ins.*, u.full_name AS sender_name, u.avatar_url AS sender_avatar
           FROM ins JOIN users u ON u.id = ins.sender_id`,
          [chat_id, req.user.id, poll.id]
        )
        await client.query('COMMIT')
        const pollData = await getPollData(poll.id, req.user.id)
        const msgRow = insRows[0]
        resultData = {
          id: msgRow.id, chat_id: msgRow.chat_id,
          sender_id: msgRow.sender_id, sender_name: msgRow.sender_name, sender_avatar: msgRow.sender_avatar,
          content: null, file_url: null, voice_url: null, voice_duration: null,
          poll_id: msgRow.poll_id, poll: pollData,
          created_at: msgRow.created_at, is_deleted: false, is_read: false, reactions: [], reply_to: null,
        }
      }
    } catch (err) {
      await client.query('ROLLBACK')
      throw err
    } finally {
      client.release()
    }

    const io = req.app.get('io')
    if (io) {
      if (channel_id) {
        io.to(`channel_${channel_id}`).emit('new_post', { post: resultData })
      } else {
        const { rows: allMembers } = await pool.query(
          'SELECT user_id, muted_until FROM chat_members WHERE chat_id = $1 AND is_active = TRUE',
          [chat_id]
        )
        io.to(`chat_${chat_id}`).emit('new_message', {
          message: resultData,
          sender: { id: resultData.sender_id, full_name: resultData.sender_name, avatar_url: resultData.sender_avatar },
        })
        for (const member of allMembers) {
          const muted = member.muted_until && new Date(member.muted_until) > new Date()
          io.to(`user_${member.user_id}`).emit('sidebar_update', {
            chat_id, last_message: '📊 Опрос',
            last_message_at: resultData.created_at, sender_id: resultData.sender_id, silent: !!muted,
          })
        }
      }
    }

    return res.status(201).json({ success: true, data: resultData })
  } catch (err) {
    console.error('createPoll error:', err)
    return res.status(500).json({ success: false, error: 'Server error' })
  }
}

const votePoll = async (req, res) => {
  const { pollId } = req.params
  const { option_id } = req.body

  if (!option_id) return res.status(400).json({ success: false, error: 'option_id is required' })

  try {
    const { rows: pollRows } = await pool.query(
      `SELECT p.id, p.chat_id, p.channel_id, p.multiple_choice
       FROM polls p
       JOIN poll_options po ON po.poll_id = p.id AND po.id = $2
       WHERE p.id = $1`,
      [pollId, option_id]
    )
    if (!pollRows.length) return res.status(404).json({ success: false, error: 'Poll or option not found' })
    const poll = pollRows[0]

    // Allow voting if the user has access to any chat/channel that contains this poll
    // (covers the original post and any forwarded copies)
    const { rows: accessRows } = await pool.query(
      `SELECT 1 FROM messages m
       JOIN chat_members cm ON cm.chat_id = m.chat_id AND cm.user_id = $2 AND cm.is_active = TRUE
       WHERE m.poll_id = $1 AND m.is_deleted = FALSE
       UNION
       SELECT 1 FROM channel_posts cp
       JOIN channel_subscribers cs ON cs.channel_id = cp.channel_id AND cs.user_id = $2
       WHERE cp.poll_id = $1 AND cp.is_deleted = FALSE
       LIMIT 1`,
      [pollId, req.user.id]
    )
    if (!accessRows.length) return res.status(403).json({ success: false, error: 'No access to this poll' })

    if (!poll.multiple_choice) {
      await pool.query(
        `DELETE FROM poll_votes WHERE poll_id = $1 AND user_id = $2`,
        [pollId, req.user.id]
      )
    }

    await pool.query(
      `INSERT INTO poll_votes (poll_id, option_id, user_id) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
      [pollId, option_id, req.user.id]
    )

    const pollData = await getPollData(pollId, req.user.id)

    const io = req.app.get('io')
    if (io) {
      // Broadcast to all chats and channels that have a message/post pointing to this poll
      // so forwarded copies also update in real time
      const { rows: chatRooms } = await pool.query(
        `SELECT DISTINCT chat_id FROM messages WHERE poll_id = $1 AND is_deleted = FALSE AND chat_id IS NOT NULL`,
        [pollId]
      )
      const { rows: channelRooms } = await pool.query(
        `SELECT DISTINCT channel_id FROM channel_posts WHERE poll_id = $1 AND is_deleted = FALSE AND channel_id IS NOT NULL`,
        [pollId]
      )
      const payload = { poll_id: parseInt(pollId), poll: pollData, voter_id: req.user.id }
      for (const r of chatRooms) io.to(`chat_${r.chat_id}`).emit('poll_update', payload)
      for (const r of channelRooms) io.to(`channel_${r.channel_id}`).emit('poll_update', payload)
    }

    return res.json({ success: true, data: pollData })
  } catch (err) {
    console.error('votePoll error:', err)
    return res.status(500).json({ success: false, error: 'Server error' })
  }
}

module.exports = { createPoll, votePoll }
