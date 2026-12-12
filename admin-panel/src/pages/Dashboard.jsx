import { useEffect, useState } from 'react';
import { api } from '../services/api';

function Card({ value, label }) {
  return (
    <div className="stat-card">
      <div className="stat-value">{value}</div>
      <div className="stat-label">{label}</div>
    </div>
  );
}

export default function Dashboard() {
  const [stats, setStats] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api
      .dashboard()
      .then(setStats)
      .catch((e) => setError(e.message));
  }, []);

  if (error) return <p style={{ color: 'var(--admin-danger)' }}>{error}</p>;
  if (!stats) return <p>Loading…</p>;

  // the server only sends the cards this person is allowed to see:
  // players = everybody, pending transactions = Approve / Reject, rooms = See Games Status, ETB in circulation = owner
  return (
    <div>
      <h1 className="page-title">Dashboard</h1>
      <div className="stat-grid">
        <Card value={stats.totalUsers} label="Registered Players" />
        {stats.pendingTransactions !== undefined && <Card value={stats.pendingTransactions} label="Pending Transactions" />}
        {stats.roomsToday !== undefined && <Card value={stats.roomsToday} label="Rooms Opened Today" />}
        {stats.totalVirtualCreditsInCirculation !== undefined && (
          <Card value={stats.totalVirtualCreditsInCirculation.toLocaleString()} label="ETB in Circulation" />
        )}
      </div>
    </div>
  );
}
