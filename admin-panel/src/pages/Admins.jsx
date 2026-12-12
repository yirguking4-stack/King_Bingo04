import AgentsEditor from '../components/AgentsEditor';

// Owner only: who is an Agent, and which activities each Agent may use.
export default function Admins() {
  return (
    <div>
      <h1 className="page-title">Admins &amp; Permissions</h1>
      <p style={{ color: 'var(--admin-muted)', maxWidth: 640 }}>
        Give a player the Agent role and choose what he may do. A switch that is OFF hides that page from the agent and the server
        refuses it. Only you (the owner) can see and change this page.
      </p>
      <AgentsEditor />
    </div>
  );
}
