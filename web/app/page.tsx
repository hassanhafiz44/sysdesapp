export const dynamic = 'force-dynamic';

export default function Home() {
  return (
    <main>
      <h1>Scaled system demo</h1>
      <p>Stateless Next.js web tier behind a load balancer. Endpoints:</p>
      <ul>
        <li><code>GET /api/whoami</code> - which container served you (watch it rotate)</li>
        <li><code>GET /api/health</code> - liveness (<code>?deep=1</code> also checks DB and Redis)</li>
        <li><code>POST /api/items</code> {'{"name": "..."}'} - write to MySQL master, invalidates cache</li>
        <li><code>GET /api/items</code> - latest 20; read-through Redis cache, else a MySQL slave</li>
        <li><code>GET /api/items/:id</code> - <code>source</code> is <code>cache</code> or the slave/master that served it</li>
        <li><code>DELETE /api/items/:id</code> - delete on master, invalidates cache</li>
      </ul>
    </main>
  );
}
