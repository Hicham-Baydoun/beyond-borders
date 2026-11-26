// Opens the emailed password link: /reset-password?token=... (FR-ACC-05).
// New staff get the same page with ?welcome=1 to choose their first password (FR-ACC-06).
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { z } from 'zod';
import { newPassword, PASSWORD_HINT } from '@bb/shared';
import { api } from '../../lib/api.js';
import { useApiForm } from '../../lib/useApiForm.js';
import { Alert, Button } from '../../components/ui';
import { FormError, FormInput } from '../../components/ui/FormField.jsx';
import AuthShell from './AuthShell.jsx';

// Same password rule as the server, plus "type it twice" (only the client needs the repeat).
const schema = z
  .object({ newPassword, repeat: z.string() })
  .refine((v) => v.newPassword === v.repeat, { path: ['repeat'], message: 'The two passwords are different. Type the same password twice.' });

export default function ResetPassword() {
  const [params] = useSearchParams();
  const token = params.get('token');
  const welcome = params.get('welcome') === '1';
  const [done, setDone] = useState(false);
  const form = useApiForm(schema, { newPassword: '', repeat: '' });

  const onSubmit = form.submit(async ({ newPassword: password }) => {
    await api('/auth/password/reset', { method: 'POST', body: { token, newPassword: password } });
    setDone(true);
  });

  const title = welcome ? 'Choose your password' : 'Choose a new password';

  if (!token) {
    return (
      <AuthShell title={title}>
        <div className="space-y-4">
          <Alert tone="danger">This link is incomplete. Open the link from your email again, or request a new one.</Alert>
          <Button to="/forgot-password" variant="secondary" className="w-full">Request a new link</Button>
        </div>
      </AuthShell>
    );
  }

  if (done) {
    return (
      <AuthShell title="Password saved">
        <div className="space-y-4">
          <Alert tone="success">
            Your password is saved. {welcome ? 'You can log in now.' : 'Any other device where you were logged in has been signed out.'}
          </Alert>
          <Button to="/login" className="w-full">Log in</Button>
        </div>
      </AuthShell>
    );
  }

  // Link problems (not valid, used or expired) come back as a form-level error with a way forward.
  const linkProblem = form.serverError && [400, 409, 410].includes(form.serverError.status);

  return (
    <AuthShell
      title={title}
      subtitle={welcome ? 'Welcome to Beyond Borders. Pick the password you will use to log in.' : PASSWORD_HINT}
      footer={<Link to="/login" className="font-semibold text-primary-700 hover:text-primary-900">Back to login</Link>}
    >
      <form onSubmit={onSubmit} className="space-y-4" noValidate>
        <FormError
          form={form}
          action={
            linkProblem && !welcome ? <Button size="sm" variant="secondary" to="/forgot-password">Get a new link</Button> : null
          }
        />
        <FormInput form={form} name="newPassword" label="New password" type="password" autoComplete="new-password" hint={PASSWORD_HINT} required />
        <FormInput form={form} name="repeat" label="Repeat the password" type="password" autoComplete="new-password" required />
        <Button type="submit" className="w-full" loading={form.formState.isSubmitting}>Save password</Button>
      </form>
    </AuthShell>
  );
}
