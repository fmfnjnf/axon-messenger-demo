import api from './axios'

export const apiCreatePoll = (data) => api.post('/api/polls', data)
export const apiVotePoll   = (pollId, optionId) => api.post(`/api/polls/${pollId}/vote`, { option_id: optionId })
