// /admin/staff: staff accounts (FR-ACC-06).
// - Super admin: everyone in every branch; chooses the role and the branch; can filter by branch.
// - Branch administrator: only the travel agents of their own branch; new people are always agents there.
// The server enforces every rule (not yourself, keep one super admin, branch limits);
// this page only shows them and explains refusals.
import { useCallback, useEffect, useState } from 'react';
import { z } from 'zod';
import { PASSWORD_HINT, newPassword, staffCreateSchema, staffCreateWithBranchSchema, staffUpdateSchema, staffUpdateWithBranchSchema } from '@bb/shared';
import { api } from '../../lib/api.js';
import { useAuth } from '../../lib/auth.jsx';
import { useApiForm } from '../../lib/useApiForm.js';
import { STAFF_ROLES, roleLabel } from '../../config/menus.js';
import { Alert, Badge, Button, ConfirmDialog, Modal, Select, Spinner, Table, useToast } from '../../components/ui';
import { FormError, FormInput } from '../../components/ui/FormField.jsx';

const roleOptions = STAFF_ROLES.map((value) => ({ value, label: roleLabel[value] }));

function StatusBadge({ member }) {
  if (member.status === 'DEACTIVATED') return <Badge tone="neutral" icon="–">Deactivated</Badge>;
  if (!member.hasPassword) return <Badge tone="warning" icon="✉">Invitation sent</Badge>;
  return <Badge tone="success" icon="✓">Active</Badge>;
}

// Super admin only: the role, and the branch unless the role is super admin (head office has no branch).
function RoleAndBranch({ form, branches }) {
  const role = form.watch('role');
  const err = form.formState.errors;
  return (
    <>
      <Select label="Role" required options={roleOptions} error={err.role?.message} {...form.register('role')} />
      {role === 'SUPER_ADMIN' ? (
        <p className="text-sm text-primary-600">Super admins work for head office and see every branch.</p>
      ) : (
        <Select
          label="Branch"
          required
          placeholder="Choose a branch"
          options={branches.filter((b) => b.active).map((b) => ({ value: String(b.id), label: b.name }))}
          error={err.branchId?.message}
          {...form.register('branchId')}
        />
      )}
    </>
  );
}

function AddStaffDialog({ open, onClose, onCreated, isSuper, branches, branchName }) {
  const form = useApiForm(isSuper ? staffCreateWithBranchSchema : staffCreateSchema, {
    fullName: '',
    email: '',
    role: 'AGENT',
    branchId: '',
  });
  const close = () => {
    form.reset();
    onClose();
  };
  const onSubmit = form.submit(async (values) => {
    const r = await api('/staff', { method: 'POST', body: values });
    form.reset();
    onCreated(r);
  });
  return (
    <Modal open={open} onClose={close} title={isSuper ? 'Add a staff member' : 'Add a travel agent'} dismissible={!form.formState.isSubmitting}>
      <form onSubmit={onSubmit} className="mt-4 space-y-4" noValidate>
        <p>
          {isSuper ? 'They get' : `They will work at ${branchName} as a travel agent, and get`} an email with a link to
          choose their password. The link is valid for 24 hours.
        </p>
        <FormError form={form} />
        <FormInput form={form} name="fullName" label="Full name" autoComplete="off" required />
        <FormInput form={form} name="email" label="Work email" type="email" autoComplete="off" required />
        {isSuper && <RoleAndBranch form={form} branches={branches} />}
        <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
          <Button variant="secondary" onClick={close} disabled={form.formState.isSubmitting}>Cancel</Button>
          <Button type="submit" loading={form.formState.isSubmitting}>Create account</Button>
        </div>
      </form>
    </Modal>
  );
}

function EditStaffDialog({ member, onClose, onSaved, isSuper, branches }) {
  const form = useApiForm(
    isSuper ? staffUpdateWithBranchSchema : staffUpdateSchema,
    isSuper
      ? { fullName: member.fullName, role: member.role, branchId: member.branchId ? String(member.branchId) : '' }
      : { fullName: member.fullName },
  );
  const onSubmit = form.submit(async (values) => {
    const r = await api(`/staff/${member.id}`, { method: 'PATCH', body: values });
    onSaved(r.staff);
  });
  return (
    <Modal open onClose={onClose} title={`Edit ${member.fullName}`} dismissible={!form.formState.isSubmitting}>
      <form onSubmit={onSubmit} className="mt-4 space-y-4" noValidate>
        <p>{isSuper ? 'A role or branch change applies from their next click. ' : ''}The email address cannot be changed.</p>
        <FormError form={form} />
        <FormInput form={form} name="fullName" label="Full name" autoComplete="off" required />
        {isSuper && <RoleAndBranch form={form} branches={branches} />}
        <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
          <Button variant="secondary" onClick={onClose} disabled={form.formState.isSubmitting}>Cancel</Button>
          <Button type="submit" loading={form.formState.isSubmitting}>Save changes</Button>
        </div>
      </form>
    </Modal>
  );
}

// Super admin only. Passwords are stored as one-way hashes, so nobody can see one; a super admin can only
// set a new one. The person is logged out everywhere and told by email.
const setPasswordSchema = z
  .object({ newPassword, repeat: z.string() })
  .refine((v) => v.newPassword === v.repeat, { path: ['repeat'], message: 'The two passwords are different. Type the same password twice.' });

function SetPasswordDialog({ member, onClose, onDone }) {
  const form = useApiForm(setPasswordSchema, { newPassword: '', repeat: '' });
  const onSubmit = form.submit(async ({ newPassword: password }) => {
    const r = await api(`/staff/${member.id}/password`, { method: 'POST', body: { newPassword: password } });
    onDone(r);
  });
  return (
    <Modal open onClose={onClose} title={`Set a new password for ${member.fullName}`} dismissible={!form.formState.isSubmitting}>
      <form onSubmit={onSubmit} className="mt-4 space-y-4" noValidate>
        <p className="text-sm text-primary-600">
          Passwords are stored encrypted one way, so the current one can never be shown. The new password replaces it,
          {' '}{member.fullName} is logged out on every device and gets an email about the change. Give them the new
          password privately and ask them to change it with &quot;Forgot password?&quot;.
        </p>
        <FormError form={form} />
        <FormInput form={form} name="newPassword" label="New password" type="password" autoComplete="new-password" hint={PASSWORD_HINT} required />
        <FormInput form={form} name="repeat" label="Type it again" type="password" autoComplete="new-password" required />
        <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
          <Button variant="secondary" onClick={onClose} disabled={form.formState.isSubmitting}>Cancel</Button>
          <Button type="submit" loading={form.formState.isSubmitting}>Set password</Button>
        </div>
      </form>
    </Modal>
  );
}

export default function Staff() {
  const { user } = useAuth();
  const isSuper = user.role === 'SUPER_ADMIN';
  const toast = useToast();
  const [state, setState] = useState({ loading: true, error: null, staff: [] });
  const [branches, setBranches] = useState([]);
  const [branchFilter, setBranchFilter] = useState('');
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState(null);
  const [deactivating, setDeactivating] = useState(null);
  const [settingPassword, setSettingPassword] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    setState((s) => ({ ...s, loading: true, error: null }));
    api(branchFilter ? `/staff?branchId=${branchFilter}` : '/staff')
      .then((r) => setState({ loading: false, error: null, staff: r.staff }))
      .catch((err) => setState({ loading: false, error: err.message, staff: [] }));
  }, [branchFilter]);
  useEffect(load, [load]);

  useEffect(() => {
    if (!isSuper) return;
    api('/branches')
      .then((r) => setBranches(r.branches))
      .catch(() => toast.error('Branches not loaded', 'Refresh the page to choose a branch.'));
  }, [isSuper, toast]);

  // A branch administrator manages only agents; the server says the same.
  const canManage = (m) => isSuper || m.role === 'AGENT';

  const replace = (updated) => setState((s) => ({ ...s, staff: s.staff.map((m) => (m.id === updated.id ? updated : m)) }));

  const deactivate = async () => {
    setBusy(true);
    try {
      const r = await api(`/staff/${deactivating.id}/deactivate`, { method: 'POST' });
      replace(r.staff);
      toast.success('Account deactivated', r.message);
      setDeactivating(null);
    } catch (err) {
      toast.error('Not deactivated', err.message);
    } finally {
      setBusy(false);
    }
  };

  const resendInvitation = async (member) => {
    try {
      const r = await api(`/staff/${member.id}/invitation`, { method: 'POST' });
      toast.success('Invitation sent', r.message);
    } catch (err) {
      toast.error('Invitation not sent', err.message);
    }
  };

  const columns = [
    {
      key: 'fullName',
      header: 'Name',
      render: (m) => (
        <span className="block">
          <span className="block font-medium text-primary-900">
            {m.fullName}
            {m.id === user.id && <span className="ml-2 text-xs font-normal text-primary-500">(you)</span>}
          </span>
          <span className="block text-xs text-primary-500">{m.email}</span>
        </span>
      ),
    },
    { key: 'role', header: 'Role', render: (m) => roleLabel[m.role] },
    ...(isSuper
      ? [{ key: 'branch', header: 'Branch', render: (m) => (m.role === 'SUPER_ADMIN' ? 'All branches' : (m.branch?.name ?? '–')) }]
      : []),
    { key: 'status', header: 'Status', render: (m) => <StatusBadge member={m} /> },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (m) =>
        m.status === 'DEACTIVATED' || !canManage(m) ? (
          <span className="text-xs text-primary-400">No actions</span>
        ) : (
          <span className="inline-flex gap-2">
            {!m.hasPassword && (
              <Button size="sm" variant="ghost" onClick={() => resendInvitation(m)}>Send invitation again</Button>
            )}
            {isSuper && m.id !== user.id && m.hasPassword && (
              <Button size="sm" variant="ghost" onClick={() => setSettingPassword(m)}>Set password</Button>
            )}
            <Button size="sm" variant="secondary" onClick={() => setEditing(m)}>Edit</Button>
            {m.id !== user.id && (
              <Button size="sm" variant="danger" onClick={() => setDeactivating(m)}>Deactivate</Button>
            )}
          </span>
        ),
    },
  ];

  return (
    <div className="space-y-8">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="eyebrow text-accent-700">Administration</p>
          <h1 className="mt-2 text-4xl">Staff accounts</h1>
          <p className="mt-2 max-w-xl text-primary-600">
            {isSuper
              ? 'Everyone who can use the staff area, in every branch. Deactivated people cannot log in.'
              : `The team at ${user.branchName}. You can add and manage its travel agents; a super admin manages administrators.`}
          </p>
        </div>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          {isSuper && (
            <Select
              label="Show"
              value={branchFilter}
              onChange={(e) => setBranchFilter(e.target.value)}
              options={[{ value: '', label: 'All branches' }, ...branches.map((b) => ({ value: String(b.id), label: b.name }))]}
            />
          )}
          <Button onClick={() => setAdding(true)}>{isSuper ? 'Add staff member' : 'Add travel agent'}</Button>
        </div>
      </header>

      {state.loading ? (
        <div className="flex justify-center py-12"><Spinner label="Loading staff" /></div>
      ) : state.error ? (
        <Alert tone="danger" title="We could not load the staff list" action={<Button size="sm" variant="secondary" onClick={load}>Try again</Button>}>
          {state.error}
        </Alert>
      ) : (
        <Table columns={columns} rows={state.staff} caption="Staff accounts" empty="No staff accounts yet." />
      )}

      <AddStaffDialog
        isSuper={isSuper}
        branches={branches}
        branchName={user.branchName}
        open={adding}
        onClose={() => setAdding(false)}
        onCreated={(r) => {
          setAdding(false);
          setState((s) => ({ ...s, staff: [...s.staff, r.staff] }));
          if (!r.emailSent) toast.error('Email not sent', r.message);
          else toast.success('Staff member added', r.message);
        }}
      />

      {settingPassword && (
        <SetPasswordDialog
          member={settingPassword}
          onClose={() => setSettingPassword(null)}
          onDone={(r) => {
            setSettingPassword(null);
            toast.success('Password changed', r.message);
          }}
        />
      )}

      {editing && (
        <EditStaffDialog
          isSuper={isSuper}
          branches={branches}
          member={editing}
          onClose={() => setEditing(null)}
          onSaved={(updated) => {
            replace(updated);
            setEditing(null);
            toast.success('Changes saved');
          }}
        />
      )}

      <ConfirmDialog
        open={Boolean(deactivating)}
        onCancel={() => setDeactivating(null)}
        onConfirm={deactivate}
        loading={busy}
        danger
        title={`Deactivate ${deactivating?.fullName ?? ''}?`}
        confirmLabel="Deactivate"
      >
        They will be logged out at once and cannot log in again. Their bookings and payments stay in the system.
      </ConfirmDialog>
    </div>
  );
}
