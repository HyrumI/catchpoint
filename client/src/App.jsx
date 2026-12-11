import { Navigate, Outlet, createBrowserRouter, useLocation } from 'react-router';
import { AuthProvider, useAuth } from './auth.jsx';
import { BannerProvider } from './banner.jsx';
import { GameShell } from './game.jsx';
import { Login, Signup } from './pages/Auth.jsx';
import { CreateGame, Home, JoinGames } from './pages/Lobby.jsx';
import Profile from './pages/Profile.jsx';
import Game from './pages/Game.jsx';
import Player from './pages/Player.jsx';
import CatchForm from './pages/CatchForm.jsx';
import Trip, { TripView } from './pages/Trip.jsx';
import Manage from './pages/Manage.jsx';
import MySettings from './pages/MySettings.jsx';
import NotFound from './pages/NotFound.jsx';

function Root() {
  return <AuthProvider><BannerProvider><Outlet /></BannerProvider></AuthProvider>;
}

// Pages below need a login; send everyone else to /login and back afterwards.
function RequireUser() {
  const { user } = useAuth();
  const location = useLocation();
  if (user === undefined) return <div className="app-loading">Loading…</div>;
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  return <Outlet />;
}

function Start() {
  const { user } = useAuth();
  if (user === undefined) return <div className="app-loading">Loading…</div>;
  return <Navigate to={user ? '/home' : '/login'} replace />;
}

export const router = createBrowserRouter([{
  element: <Root />,
  children: [
    { path: '/', element: <Start /> },
    { path: '/login', element: <Login /> },
    { path: '/signup', element: <Signup /> },
    {
      element: <RequireUser />,
      children: [
        { path: '/home', element: <Home /> },
        { path: '/create', element: <CreateGame /> },
        { path: '/join', element: <JoinGames /> },
        { path: '/profile', element: <Profile /> },
        {
          path: '/game/:gid',
          element: <GameShell />,
          children: [
            { index: true, element: <Game /> },
            { path: 'submit', element: <CatchForm /> },
            { path: 'catch/:cid/edit', element: <CatchForm /> },
            { path: 'player/:uid', element: <Player /> },
            { path: 'trip', element: <Trip /> },
            { path: 'trips/:tid', element: <TripView /> },
            { path: 'manage', element: <Manage /> },
            { path: 'my-settings', element: <MySettings /> },
          ],
        },
      ],
    },
    { path: '*', element: <NotFound /> },
  ],
}]);
