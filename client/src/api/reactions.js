import api from './axios'

export const apiAddReaction = (data) => api.post('/api/reactions', data)
export const apiGetReactions = (params) => api.get('/api/reactions', { params })
