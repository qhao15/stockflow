import { Chip } from '@mui/material';

// pending: sent from the customer app, waiting for Staff to confirm or reject it.
export const SO_STATUSES = {
  pending: { label: 'Pending', color: 'warning' },
  completed: { label: 'Completed', color: 'success' },
  cancelled: { label: 'Cancelled', color: 'error' },
  rejected: { label: 'Rejected', color: 'default' },
};

export function StatusChip({ status, size = 'small' }) {
  const s = SO_STATUSES[status] ?? { label: status, color: 'default' };
  return <Chip label={s.label} color={s.color} size={size} variant="outlined" sx={{ fontWeight: 600 }} />;
}
