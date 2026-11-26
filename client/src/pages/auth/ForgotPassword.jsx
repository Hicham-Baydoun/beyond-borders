// "Forgot password" (FR-ACC-05): asks for a reset link. The server gives the same answer for every
// email, so this page never reveals whether an account exists.
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { emailOnlySchema } from '@bb/shared';
import { api } from '../../lib/api.js';
import { useApiForm } from '../../lib/useApiForm.js';
import { Alert, Button } from '../../components/ui';
import { FormError, FormInput } from '../../components/ui/FormField.jsx';
import AuthShell from './AuthShell.jsx';

export default function ForgotPassword() {
  const [sentTo, setSentTo] = useState(null);
  const form = useApiForm(emailOnlySchema, { email: '' });

  const onSubmit = form.submit(async ({ email }) => {
    await api('/auth/password/forgot', { method: 'POST', body: { email } });
    setSentTo(email);
  });

  return (
    <AuthShell
      title="Forgot your password?"
      subtitle="Enter your email and we'll send you a link to choose a new one."
      footer={
        <Link to="/login" className="font-semibold text-primary-700 hover:text-primary-900">Back to login</Link>
      }
    >
      {sentTo ? (
        <div className="space-y-4">
          <Alert tone="success" title="Check your inbox">
            If {sentTo} is registered, we have sent a link to it. The link works once, for 30 minutes.
          </Alert>
          <p className="text-sm text-primary-600">
            Nothing arrived after a few minutes? Check your spam folder, then{' '}
            <button type="button" className="font-semibold text-primary-700 underline" onClick={() => setSentTo(null)}>
              try again
            </button>
            .
          </p>
        </div>
      ) : (
        <form onSubmit={onSubmit} className="space-y-4" noValidate>
          <FormError form={form} />
          <FormInput form={form} name="email" label="Email" type="email" autoComplete="email" required />
          <Button type="submit" className="w-full" loading={form.formState.isSubmitting}>Send me a link</Button>
        </form>
      )}
    </AuthShell>
  );
}
