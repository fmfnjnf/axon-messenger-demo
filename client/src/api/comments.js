import api from './axios'

export const apiGetComments   = (postId)              => api.get(`/api/posts/${postId}/comments`)
export const apiAddComment    = (postId, content)     => api.post(`/api/posts/${postId}/comments`, { content })
export const apiDeleteComment = (commentId)           => api.delete(`/api/comments/${commentId}`)
