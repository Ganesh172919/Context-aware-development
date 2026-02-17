import LoginForm from './loginForm';

export default function Page(): React.ReactNode {
  return (
    <main>
      <div className="card">
        <h1 style={{ marginTop: 0 }}>Sign in</h1>
        <p className="muted">Use email magic link (Supabase Auth).</p>
        <LoginForm />
      </div>
    </main>
  );
}
