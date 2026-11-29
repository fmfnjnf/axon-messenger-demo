import { Outlet } from 'react-router-dom'
import Sidebar from '../../components/admin/Sidebar'
import Topbar from '../../components/admin/Topbar'

export default function AdminLayout() {
  return (
    <div className="h-viewport" style={{
      display: 'flex',
      overflow: 'hidden',
      background: 'var(--bg)',
    }}>
      <Sidebar />

      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
        <Topbar />

        <main style={{
          flex: 1,
          overflowY: 'auto',
          padding: '28px',
        }}>
          <Outlet />
        </main>
      </div>
    </div>
  )
}
