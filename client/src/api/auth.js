import api from './axios'

// /register now starts a pending registration and emails a code; it
// returns 202 with { email } instead of issuing the JWT. The JWT comes
// out of /verify-registration once the candidate proves the email.
export const apiRegister                = (data) => api.post('/api/auth/register', data)
export const apiVerifyRegistration      = (data) => api.post('/api/auth/verify-registration', data)
export const apiResendRegistrationCode  = (data) => api.post('/api/auth/resend-registration-code', data)
export const apiLogin = (data) => api.post('/api/auth/login', data)
export const apiLogout = () => api.post('/api/auth/logout')
export const apiForgotPassword = (data) => api.post('/api/auth/forgot-password', data)
export const apiVerifyCode = (data) => api.post('/api/auth/verify-code', data)
export const apiResetPassword = (data) => api.post('/api/auth/reset-password', data)

// Sessions / Devices
export const apiGetSessions             = () => api.get('/api/auth/sessions')
export const apiRevokeSession           = (id) => api.delete(`/api/auth/sessions/${id}`)
export const apiRevokeAllOtherSessions  = () => api.delete('/api/auth/sessions/all-others')

// QR-code login
export const apiQrGenerate = () => api.post('/api/auth/qr/generate')
export const apiQrScan     = (token) => api.post('/api/auth/qr/scan', { token })
export const apiQrConfirm  = (token, password) => api.post('/api/auth/qr/confirm', { token, password })
export const apiQrReject   = (token) => api.post('/api/auth/qr/reject', { token })
export const apiQrClaim    = (claim_code) => api.post('/api/auth/qr/claim', { claim_code })
