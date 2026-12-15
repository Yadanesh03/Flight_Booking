import { QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import './index.css';
import { RequireAdmin, RequireAuth } from './auth/guards';
import { Layout } from './components/Layout';
import { AccountPage } from './pages/AccountPage';
import { AdminAircraftPage } from './pages/admin/AdminAircraftPage';
import { AdminFlightsPage } from './pages/admin/AdminFlightsPage';
import { BookingPage } from './pages/BookingPage';
import { BookingsPage } from './pages/BookingsPage';
import { CheckoutPage } from './pages/CheckoutPage';
import { LoginPage, RegisterPage } from './pages/AuthPages';
import { NotFoundPage } from './pages/NotFoundPage';
import { ResultsPage } from './pages/ResultsPage';
import { SearchPage } from './pages/SearchPage';
import { SeatMapPage } from './pages/SeatMapPage';
import { queryClient, setLoginRedirect } from './queryClient';

const router = createBrowserRouter([
  {
    element: <Layout />,
    children: [
      { path: '/', element: <SearchPage /> },
      { path: '/flights', element: <ResultsPage /> },
      { path: '/flights/:flightId/seats', element: <SeatMapPage /> },
      { path: '/checkout/:flightId', element: <RequireAuth><CheckoutPage /></RequireAuth> },
      { path: '/bookings', element: <RequireAuth><BookingsPage /></RequireAuth> },
      { path: '/bookings/:bookingRef', element: <RequireAuth><BookingPage /></RequireAuth> },
      { path: '/account', element: <RequireAuth><AccountPage /></RequireAuth> },
      { path: '/login', element: <LoginPage /> },
      { path: '/register', element: <RegisterPage /> },
      { path: '/admin/aircraft', element: <RequireAdmin><AdminAircraftPage /></RequireAdmin> },
      { path: '/admin/flights', element: <RequireAdmin><AdminFlightsPage /></RequireAdmin> },
      { path: '*', element: <NotFoundPage /> }
    ]
  }
]);

setLoginRedirect(() => {
  const { pathname, search } = router.state.location;
  if (pathname === '/login' || pathname === '/register') return;
  void router.navigate(`/login?next=${encodeURIComponent(pathname + search)}`, { replace: true });
});

const root = document.getElementById('root');
if (root === null) throw new Error('#root missing');
createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </StrictMode>
);
