import { useEffect, useState } from "react";
import axios from "axios";
import Login from "./Login";
import AuthenticatedApp from "./AuthenticatedApp";

export default function App() {
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [isAuthenticated, setIsAuthenticated] = useState(false);

  const handleLogout = () => {
    setIsAuthenticated(false);
    window.history.replaceState(null, "", "/");
    window.location.replace("/");
  };

  useEffect(() => {
    const checkAuth = async () => {
      try {
        const response = await axios.get("/api/auth-check");
        const authenticated = response?.data?.authenticated === true;
        setIsAuthenticated(authenticated);
      } catch (error) {
        setIsAuthenticated(false);
      } finally {
        setCheckingAuth(false);
      }
    };

    checkAuth();
  }, []);

  if (checkingAuth) {
    return (
      <main className="min-h-screen bg-slate-950 text-slate-100 grid place-items-center p-6">
        <div className="text-center">
          <h1 className="text-2xl font-semibold">
            Endpoint Monitoring Console
          </h1>
          <p className="text-slate-400 mt-2">Checking authentication...</p>
        </div>
      </main>
    );
  }

  if (!isAuthenticated) {
    return <Login onLoginSuccess={() => setIsAuthenticated(true)} />;
  }

  return <AuthenticatedApp onLogout={handleLogout} />;
}
