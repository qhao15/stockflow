import { useCallback, useEffect, useState } from 'react';
import {
  Alert, Box, Button, Card, CardContent, Chip, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle,
  IconButton, Skeleton, Stack, TextField, Tooltip, Typography,
} from '@mui/material';
import PersonAddIcon from '@mui/icons-material/PersonAddAlt1';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import api, { errorMessage } from '../../lib/api';
import { daysAgo, formatDate } from '../../lib/format';

// The customer's logins for the customer app. Staff invite a person and pass the one-time code
// on; the same "New code" works when someone forgot their password.

function StatusChip({ account }) {
  const chip = {
    invited: { label: `Invited · until ${formatDate(account.inviteExpiresAt)}`, color: 'info' },
    expired: { label: 'Invite expired', color: 'warning' },
    active: { label: 'Active', color: 'success' },
    inactive: { label: 'Deactivated', color: 'default' },
  }[account.status];
  return <Chip size="small" variant="outlined" label={chip.label} color={chip.color} />;
}

function InviteDialog({ open, customer, onClose, onInvited }) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  // Starts from the customer's contact person, the usual first login.
  useEffect(() => {
    if (!open) return;
    setName(customer.contactName ?? '');
    setEmail(customer.email ?? '');
    setError('');
  }, [open, customer]);

  const submit = async (event) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const res = await api.post(`/customers/${customer.id}/accounts`, { name, email });
      onInvited(res.data);
    } catch (err) {
      setError(errorMessage(err, 'Could not create the invite'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onClose={busy ? undefined : onClose} fullWidth maxWidth="xs" component="form" onSubmit={submit}>
      <DialogTitle>Invite to the customer app</DialogTitle>
      <DialogContent>
        <DialogContentText sx={{ mb: 2 }}>
          You get a one-time code to give to this person. With it they choose a password in the app.
        </DialogContentText>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        <Stack spacing={2}>
          <TextField label="Name" value={name} onChange={(e) => setName(e.target.value)} required autoFocus inputProps={{ maxLength: 100 }} />
          <TextField label="Email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required helperText="They sign in with this email" />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button type="submit" variant="contained" disabled={busy}>Create invite</Button>
      </DialogActions>
    </Dialog>
  );
}

// The code is shown here once; the server only keeps a hash of it.
function CodeDialog({ invite, onClose }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => setCopied(false), [invite]);
  if (!invite) return null;
  const { account, code } = invite;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="xs" aria-labelledby="invite-code-title">
      <DialogTitle id="invite-code-title">Code for {account.name}</DialogTitle>
      <DialogContent>
        <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 1, py: 2, mb: 2, bgcolor: 'action.hover', borderRadius: 1 }}>
          <Typography sx={{ fontFamily: 'monospace', fontSize: 28, fontWeight: 700, letterSpacing: 2 }} aria-label="Invite code">{code}</Typography>
          <Tooltip title={copied ? 'Copied' : 'Copy'}>
            <IconButton onClick={copy} aria-label="Copy code"><ContentCopyIcon /></IconButton>
          </Tooltip>
        </Box>
        <DialogContentText>
          Give this code to {account.name}. In the StockFlow customer app they enter <b>{account.email}</b>, this code and a new password.
        </DialogContentText>
        <Alert severity="warning" sx={{ mt: 2 }}>
          Valid until {formatDate(account.inviteExpiresAt)}, for one use. It is shown only now: if it gets lost, create a new code.
        </Alert>
      </DialogContent>
      <DialogActions>
        <Button variant="contained" onClick={onClose}>Done</Button>
      </DialogActions>
    </Dialog>
  );
}

// onChange: called after any change, e.g. to reload the History card.
export default function AppAccess({ customer, canManage, onChange }) {
  const [accounts, setAccounts] = useState(null);
  const [error, setError] = useState('');
  const [inviting, setInviting] = useState(false);
  const [invite, setInvite] = useState(null);
  const [busyId, setBusyId] = useState(null);

  const load = useCallback(() => {
    api
      .get(`/customers/${customer.id}/accounts`)
      .then((res) => setAccounts(res.data.accounts))
      .catch((err) => setError(errorMessage(err, 'Could not load the app logins')));
  }, [customer.id]);

  // Also when the customer is (de)activated, which turns its logins on or off.
  useEffect(load, [load, customer.isActive]);

  const changed = () => {
    load();
    onChange?.();
  };

  const act = async (account, request) => {
    setBusyId(account.id);
    setError('');
    try {
      const res = await request();
      if (res.data.code) setInvite(res.data);
      changed();
    } catch (err) {
      setError(errorMessage(err, 'Could not update the login'));
    } finally {
      setBusyId(null);
    }
  };
  const base = `/customers/${customer.id}/accounts`;

  return (
    <Card>
      <CardContent>
        <Box sx={{ display: 'flex', alignItems: 'center', mb: 0.5 }}>
          <Typography variant="h6" fontWeight={600} sx={{ flexGrow: 1 }}>App access</Typography>
          {canManage && (
            <Tooltip title={customer.isActive ? '' : 'Activate the customer first'}>
              <span>
                <Button size="small" startIcon={<PersonAddIcon />} onClick={() => setInviting(true)} disabled={!customer.isActive}>Invite</Button>
              </span>
            </Tooltip>
          )}
        </Box>
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1 }}>
          Logins for the customer app{customer.isActive ? '' : ': turned off while the customer is inactive'}
        </Typography>
        {error && <Alert severity="error" sx={{ mb: 1 }}>{error}</Alert>}
        {!accounts && !error && <Skeleton variant="rounded" height={60} />}
        {accounts?.length === 0 && <Typography variant="body2" color="text.secondary">No logins yet.</Typography>}
        {accounts?.length > 0 && (
          <Stack component="ul" aria-label="App logins" sx={{ listStyle: 'none', p: 0, m: 0 }}>
            {accounts.map((a) => (
              <Box component="li" key={a.id} sx={{ borderTop: 1, borderColor: 'divider', py: 1 }}>
                <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 1 }}>
                  <Box sx={{ flexGrow: 1, minWidth: 0 }}>
                    <Typography variant="body2" fontWeight={600} noWrap>{a.name}</Typography>
                    <Typography variant="body2" color="text.secondary" noWrap>{a.email}</Typography>
                  </Box>
                  <StatusChip account={a} />
                </Box>
                <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
                  {a.lastLoginAt ? `Last sign-in ${daysAgo(a.lastLoginAt)}` : 'Never signed in'}
                  {a.newCodePending && ` · new code valid until ${formatDate(a.inviteExpiresAt)}`}
                </Typography>
                {canManage && (
                  <Box sx={{ display: 'flex', gap: 1, mt: 0.5 }}>
                    {a.isActive && (
                      <Tooltip title={a.status === 'active' ? 'For a forgotten password' : ''}>
                        <span>
                          <Button size="small" disabled={busyId === a.id || !customer.isActive} onClick={() => act(a, () => api.post(`${base}/${a.id}/invite`))}>
                            New code
                          </Button>
                        </span>
                      </Tooltip>
                    )}
                    <Button
                      size="small"
                      color={a.isActive ? 'error' : 'primary'}
                      disabled={busyId === a.id}
                      onClick={() => act(a, () => api.patch(`${base}/${a.id}`, { isActive: !a.isActive }))}
                      aria-label={`${a.isActive ? 'Deactivate' : 'Reactivate'} ${a.email}`}
                    >
                      {a.isActive ? 'Deactivate' : 'Reactivate'}
                    </Button>
                  </Box>
                )}
              </Box>
            ))}
          </Stack>
        )}
      </CardContent>

      <InviteDialog
        open={inviting}
        customer={customer}
        onClose={() => setInviting(false)}
        onInvited={(result) => {
          setInviting(false);
          setInvite(result);
          changed();
        }}
      />
      <CodeDialog invite={invite} onClose={() => setInvite(null)} />
    </Card>
  );
}
