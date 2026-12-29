import { createBrowserRouter, Outlet, ScrollRestoration } from 'react-router-dom';
import { AuthProvider } from './lib/auth';
import { MarketingLayout } from './components/MarketingLayout';
import { AppLayout } from './components/AppLayout';
import Landing from './pages/marketing/Landing';
import Pricing from './pages/marketing/Pricing';
import Docs from './pages/marketing/Docs';
import Login from './pages/auth/Login';
import Signup from './pages/auth/Signup';
import AcceptInvite from './pages/auth/AcceptInvite';
import { ForgotPassword, ResetPassword } from './pages/auth/PasswordReset';
import { Privacy, Terms } from './pages/marketing/Legal';
import DevPortal from './pages/portal/DevPortal';
import Overview from './pages/app/Overview';
import Services from './pages/app/Services';
import ServiceDetail from './pages/app/ServiceDetail';
import Flows from './pages/app/Flows';
import FlowEditor from './pages/app/FlowEditor';
import Webhooks from './pages/app/Webhooks';
import EndpointDetail from './pages/app/EndpointDetail';
import Sources from './pages/app/Sources';
import Logs from './pages/app/Logs';
import Monitors from './pages/app/Monitors';
import MonitorDetail from './pages/app/MonitorDetail';
import ApiKeys from './pages/app/ApiKeys';
import Portal from './pages/app/Portal';
import Team from './pages/app/Team';
import Billing from './pages/app/Billing';
import Settings from './pages/app/Settings';
import NotFound, { RouteError } from './pages/NotFound';

function Root() {
  return (
    <AuthProvider>
      <ScrollRestoration />
      <Outlet />
    </AuthProvider>
  );
}

export const router = createBrowserRouter([
  {
    element: <Root />,
    errorElement: <RouteError />,
    children: [
      {
        element: <MarketingLayout />,
        children: [
          { path: '/', element: <Landing /> },
          { path: '/pricing', element: <Pricing /> },
          { path: '/docs', element: <Docs /> },
          { path: '/terms', element: <Terms /> },
          { path: '/privacy', element: <Privacy /> },
        ],
      },
      { path: '/login', element: <Login /> },
      { path: '/signup', element: <Signup /> },
      { path: '/invite/:token', element: <AcceptInvite /> },
      { path: '/forgot-password', element: <ForgotPassword /> },
      { path: '/reset-password', element: <ResetPassword /> },
      { path: '/portal/:slug', element: <DevPortal /> },
      {
        path: '/app',
        element: <AppLayout />,
        errorElement: <RouteError />,
        children: [
          { index: true, element: <Overview /> },
          { path: 'services', element: <Services /> },
          { path: 'services/:id', element: <ServiceDetail /> },
          { path: 'flows', element: <Flows /> },
          { path: 'flows/:id', element: <FlowEditor /> },
          { path: 'webhooks', element: <Webhooks /> },
          { path: 'webhooks/endpoints/:id', element: <EndpointDetail /> },
          { path: 'sources', element: <Sources /> },
          { path: 'logs', element: <Logs /> },
          { path: 'monitors', element: <Monitors /> },
          { path: 'monitors/:id', element: <MonitorDetail /> },
          { path: 'keys', element: <ApiKeys /> },
          { path: 'portal', element: <Portal /> },
          { path: 'team', element: <Team /> },
          { path: 'billing', element: <Billing /> },
          { path: 'settings', element: <Settings /> },
        ],
      },
      { path: '*', element: <NotFound /> },
    ],
  },
]);
