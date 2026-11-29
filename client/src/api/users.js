import api from './axios'

export const apiUploadAvatar   = (file)   => {
  const form = new FormData()
  form.append('photo', file)
  return api.post('/api/files/upload', form)
}

export const apiGetMe          = ()       => api.get('/api/users/me')
export const apiUpdateMe       = (data)   => api.put('/api/users/me', data)
export const apiSearchUsers    = (q)      => api.get('/api/users/search', { params: { q } })
export const apiSetUsername    = (username) => api.post('/api/users/username', { username })
export const apiDeleteUsername = ()       => api.delete('/api/users/username')

export const apiChangePassword  = (data)   => api.post('/api/users/change-password', data)

export const apiBlockUser       = (userId) => api.post(`/api/users/block/${userId}`)
export const apiUnblockUser     = (userId) => api.delete(`/api/users/block/${userId}`)
export const apiGetBlockedUsers = ()       => api.get('/api/users/blocked')
export const apiGetUserProfile  = (userId) => api.get(`/api/users/${userId}/profile`)
