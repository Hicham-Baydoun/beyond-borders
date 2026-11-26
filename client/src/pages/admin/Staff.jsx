// /admin/staff: the administrator creates, edits and deactivates staff accounts (FR-ACC-06).
// The server enforces every rule (administrator only, not yourself, keep one administrator);
// this page only shows them and explains refusals.
import { useCallback, useEffect, useState } from 'react';
import { staffCreateSchema, staffUpdateSchema } from '@bb/shared';
import { api } from '../../lib/api.js';
import { useAuth } from '../../lib/auth.jsx';
import { useApiForm } from '../../lib/useApiForm.js';
import { roleLabel } from '../../config/menus.js';
import { Alert, Badge, Button, ConfirmDialog, Modal, Select, Spinner, Table, useToast } from '../../components/ui';
import { FormError, FormInput } from '../../components/ui/FormField.jsx';

const roleOptions = [
  { value: 'AGENT', label: roleLabel.AGENT },
  { value: 'ADMINISTRATOR', label: roleLabel.ADMINISTRATOR },
];

function StatusBadge({ member }) {
  if (member.status === 'DEACTIVATED') return <Badge tone="neutral" icon="–">Deactivated</Badge>;
  if (!member.hasPassword) return <Badge tone="warning" icon="✉">Invitation sent</Badge>;
  return <Badge tone="success" icon="✓">Active</Badge>;
}

function RoleSelect({ form }) {
  return (
    <Select label="Role" required options={roleOptions} error={form.formState.errors.role?.message} {...form.register('role')} />
  );
}

function AddStaffDialog({ open, onClose, onCreated }) {
  const form = useApiForm(staffCreateSchema, { fullName: '', email: '', role: 'AGENT' });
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
    <Modal open={open} onClose={close} title="Add a staff member" dismissible={!form.formState.isSubmitting}>
      <form onSubmit={onSubmit} className="mt-4 space-y-4" noValidate>
        <p>They get an email with a link to choose their password. The link is valid for 24 hours.</p>
        <FormError form={form} />
        <FormInput form={form} name="fullName" label="Full name" autoComplete="off" required />
        <FormInput form={form} name="email" label="Work email" type="email" autoComplete="off" required />
        <RoleSelect form={form} />
        <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
          <Button variant="secondary" onClick={close} disabled={form.formState.isSubmitting}>Cancel</Button>
          <Button type="submit" loading={form.formState.isSubmitting}>Create account</Button>
        </div>
      </form>
    </Modal>
  );
}

function EditStaffDialog({ member, onClose, onSaved }) {
  const form = useApiForm(staffUpdateSchema, { fullName: member.fullName, role: member.role });
  const onSubmit = form.submit(async (values) => {
    const r = await api(`/staff/${member.id}`, { method: 'PATCH', body: values });
    onSaved(r.staff);
  });
  return (
    <Modal open onClose={onClose} title={`Edit ${member.fullName}`} dismissible={!form.formState.isSubmitting}>
      <form onSubmit={onSubmit} className="mt-4 space-y-4" noValidate>
        <p>A role change applies from their next click. The email address cannot be changed.</p>
        <FormError form={form} />
        <FormInput form={form} name="fullName" label="Full name" autoComplete="off" required />
        <RoleSelect form={form} />
        <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
          <Button variant="secondary" onClick={onClose} disabled={form.formState.isSubmitting}>Cancel</Button>
          <Button type="submit" loading={form.formState.isSubmitting}>Save changes</Button>
        </div>
      </form>
    </Modal>
  );
}

export default function Staff() {
  const { user } = useAuth();
  const toast = useToast();
  const [state, setState] = useState({ loading: true, error: null, staff: [] });
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState(null);
  const [deactivating, setDeactivating] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    setState((s) => ({ ...s, loading: true, error: null }));
    api('/staff')
      .then((r) => setState({ loading: false, error: null, staff: r.staff }))
      .catch((err) => setState({ loading: false, error: err.message, staff: [] }));
  }, []);
  useEffect(load, [load]);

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
    { key: 'status', header: 'Status', render: (m) => <StatusBadge member={m} /> },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (m) =>
        m.status === 'DEACTIVATED' ? (
          <span className="text-xs text-primary-400">No actions</span>
        ) : (
          <span className="inline-flex gap-2">
            {!m.hasPassword && (
              <Button size="sm" variant="ghost" onClick={() => resendInvitation(m)}>Send invitation again</Button>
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
            Travel agents and administrators who can use the staff area. Deactivated people cannot log in.
          </p>
        </div>
        <Button onClick={() => setAdding(true)}>Add staff member</Button>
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
        open={adding}
        onClose={() => setAdding(false)}
        onCreated={(r) => {
          setAdding(false);
          setState((s) => ({ ...s, staff: [...s.staff, r.staff] }));
          if (r.message.includes('could not')) toast.error('Email not sent', r.message);
          else toast.success('Staff member added', r.message);
        }}
      />

      {editing && (
        <EditStaffDialog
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
