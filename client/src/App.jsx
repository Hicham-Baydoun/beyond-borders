// Route map of the three areas in SRS Table 8. Pages not built yet show ComingSoon with their Jira ticket.
// Staff pages come from config/menus.js, so a menu entry and its route are added in one place.
import { Route, Routes } from 'react-router-dom';
import Layout from './components/Layout.jsx';
import RequireRole from './components/RequireRole.jsx';
import StaffLayout from './components/StaffLayout.jsx';
import { ADMIN_ROLES, STAFF_ROLES, staffPages } from './config/menus.js';
import ComingSoon from './pages/ComingSoon.jsx';
import Credits from './pages/Credits.jsx';
import DevUi from './pages/DevUi.jsx';
import Home from './pages/Home.jsx';
import NotFound from './pages/NotFound.jsx';
import Confirm from './pages/auth/Confirm.jsx';
import Login from './pages/auth/Login.jsx';
import Register from './pages/auth/Register.jsx';
import ForgotPassword from './pages/auth/ForgotPassword.jsx';
import ResetPassword from './pages/auth/ResetPassword.jsx';
import Dashboard from './pages/staff/Dashboard.jsx';
import Maintenance from './pages/admin/Maintenance.jsx';
import Staff from './pages/admin/Staff.jsx';
import Branches from './pages/admin/Branches.jsx';
import Catalog from './pages/admin/Catalog.jsx';
import PackageEditor from './pages/admin/PackageEditor.jsx';
import Search from './pages/trips/Search.jsx';
import PackageDetails from './pages/trips/PackageDetails.jsx';
import Book from './pages/booking/Book.jsx';
import BookingSummary from './pages/booking/BookingSummary.jsx';
import PaymentResult from './pages/booking/PaymentResult.jsx';
import MyBookings from './pages/booking/MyBookings.jsx';
import Customers from './pages/agent/Customers.jsx';
import CustomerRecord from './pages/agent/CustomerRecord.jsx';
import Bookings from './pages/agent/Bookings.jsx';
import NewBooking from './pages/agent/NewBooking.jsx';
import StaffBooking from './pages/agent/StaffBooking.jsx';
import Payments from './pages/agent/Payments.jsx';

// Staff pages that exist. Every other menu entry shows ComingSoon with its Jira ticket.
const builtPages = {
  '/agent/customers': <Customers />,
  '/agent/bookings': <Bookings />,
  '/agent/bookings/new': <NewBooking />,
  '/agent/payments': <Payments />,
  '/admin/branches': <Branches />,
  '/admin/catalog': <Catalog />,
  '/admin/staff': <Staff />,
  '/admin/maintenance': <Maintenance />,
};

const Soon = (title, ticket) => <ComingSoon title={title} ticket={ticket} />;
// An item limited to some roles (config/menus.js `roles`) gets its own guard, so typing the URL shows the 403 page.
const route = (item) => {
  const page = <Route key={item.to} path={item.to.slice(1)} element={builtPages[item.to] ?? Soon(item.label, item.ticket)} />;
  if (!item.roles) return page;
  return (
    <Route key={item.to} element={<RequireRole roles={item.roles} />}>
      {page}
    </Route>
  );
};

export default function App() {
  return (
    <Routes>
      {/* Public site: visitors and customers */}
      <Route element={<Layout />}>
        <Route index element={<Home />} />
        <Route path="search" element={<Search />} />
        <Route path="packages/:id" element={<PackageDetails />} />
        {/* Visitors are sent to login by the page itself, with a booking message (FR-BKG-01) */}
        <Route path="book/:departureId" element={<Book />} />
        <Route path="login" element={<Login />} />
        <Route path="register" element={<Register />} />
        <Route path="confirm" element={<Confirm />} />
        <Route path="forgot-password" element={<ForgotPassword />} />
        <Route path="reset-password" element={<ResetPassword />} />
        <Route path="credits" element={<Credits />} />
        <Route element={<RequireRole roles={['CUSTOMER']} />}>
          <Route path="my-bookings" element={<MyBookings />} />
          <Route path="bookings/:ref" element={<BookingSummary />} />
          <Route path="payment/success" element={<PaymentResult outcome="success" />} />
          <Route path="payment/cancelled" element={<PaymentResult outcome="cancelled" />} />
          <Route path="profile" element={Soon('Profile', 'M1 Accounts (KAN-6)')} />
        </Route>

        {/* Component gallery for reviewers, development builds only */}
        {import.meta.env.DEV && <Route path="dev/ui" element={<DevUi />} />}
        <Route path="*" element={<NotFound />} />
      </Route>

      {/* Staff area: agents get the front desk; administrators and super admins also get administration */}
      <Route element={<RequireRole roles={STAFF_ROLES} standalone />}>
        <Route element={<StaffLayout />}>
          <Route path="agent" element={<Dashboard />} />
          <Route path="agent/customers/:id" element={<CustomerRecord />} />
          <Route path="agent/bookings/:ref" element={<StaffBooking />} />
          {staffPages.filter((p) => p.to.startsWith('/agent/')).map(route)}
          <Route element={<RequireRole roles={ADMIN_ROLES} />}>
            <Route path="admin" element={<Dashboard />} />
            {staffPages.filter((p) => p.to.startsWith('/admin/')).map(route)}
            <Route path="admin/catalog/packages/:id" element={<PackageEditor />} />
          </Route>
        </Route>
      </Route>
    </Routes>
  );
}
