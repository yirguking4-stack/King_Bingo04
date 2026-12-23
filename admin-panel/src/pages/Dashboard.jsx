import { useEffect, useState } from 'react';
import { api } from '../services/api';

const fmt = (n) => Number(n || 0).toLocaleString(undefined, { maximumFractionDigits: 2 });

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

      {/* Daily commission: the server sends this to the OWNER only */}
      {stats.commission && (
        <>
          <h2 className="page-title" style={{ fontSize: 22, marginTop: 28 }}>Commission today (Ethiopian time)</h2>
          <div className="stat-grid">
            <Card value={`${fmt(stats.commission.today.total)} ETB`} label="Total today" />
            <Card value={`${fmt(stats.commission.today.bingo)} ETB`} label="King Bingo" />
            <Card value={`${fmt(stats.commission.today.ludo)} ETB`} label="King Ludo" />
            <Card value={`${fmt(stats.commission.today.dama)} ETB`} label="King Dama" />
          </div>
          <h2 className="page-title" style={{ fontSize: 22, marginTop: 28 }}>Last 14 days</h2>
          <div style={{ overflowX: 'auto' }}>
            <table>
              <thead>
                <tr>
                  <th>Date</th>
                  <th>King Bingo</th>
                  <th>King Ludo</th>
                  <th>King Dama</th>
                  <th>Total</th>
                </tr>
              </thead>
              <tbody>
                {stats.commission.days.map((d) => (
                  <tr key={d.date}>
                    <td>{d.date}</td>
                    <td>{fmt(d.bingo)}</td>
                    <td>{fmt(d.ludo)}</td>
                    <td>{fmt(d.dama)}</td>
                    <td><b>{fmt(d.total)}</b></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
