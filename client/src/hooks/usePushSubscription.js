import { useEffect, useRef } from 'react'
import api from '../api/axios'

async function getVapidKey() {
  const res = await api.get('/api/push/vapid-key')
  return res.data.data.publicKey
}

function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - base64String.length % 4) % 4)
  const base64  = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/')
  const raw     = atob(base64)
  return Uint8Array.from([...raw].map(c => c.charCodeAt(0)))
}

async function subscribeToPush() {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) return null
  if (Notification.permission !== 'granted') return null

  try {
    const reg        = await navigator.serviceWorker.ready
    const publicKey  = await getVapidKey()
    const existing   = await reg.pushManager.getSubscription()
    if (existing) return existing

    return await reg.pushManager.subscribe({
      userVisibleOnly:      true,
      applicationServerKey: urlBase64ToUint8Array(publicKey),
    })
  } catch (err) {
    console.warn('Push subscribe failed:', err)
    return null
  }
}

async function registerSubscription(sub) {
  const json = sub.toJSON()
  await api.post('/api/push/subscribe', {
    endpoint: json.endpoint,
    keys:     json.keys,
  })
}

/**
 * One-shot helper for calling right after Notification.requestPermission() resolves.
 */
export async function subscribePushAfterPermission() {
  const sub = await subscribeToPush()
  if (sub) await registerSubscription(sub).catch(() => {})
}

/**
 * Subscribes this device to Web Push after notification permission is granted.
 * Re-runs whenever `permissionGranted` flips to true.
 */
export function usePushSubscription(permissionGranted) {
  const registered = useRef(false)

  useEffect(() => {
    if (!permissionGranted || registered.current) return

    subscribeToPush()
      .then(sub => {
        if (!sub) return
        return registerSubscription(sub)
      })
      .then(() => { registered.current = true })
      .catch(() => {})
  }, [permissionGranted])
}
