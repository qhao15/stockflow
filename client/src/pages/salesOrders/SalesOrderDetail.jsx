import { useCallback, useEffect, useState } from 'react';
import { Link as RouterLink, useLocation, useNavigate, useParams } from 'react-router-dom';
import {
  Alert, Box, Button, Card, CardContent, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle,
  Link, Skeleton, Snackbar, Stack, Table, TableBody, TableCell, TableHead, TableRow, TextField, Typography,
} from '@mui/material';
import Grid from '@mui/material/Grid2';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import PictureAsPdfIcon from '@mui/icons-material/PictureAsPdf';
import CloseIcon from '@mui/icons-material/Close';
import CheckIcon from '@mui/icons-material/Check';
import PhoneIphoneIcon from '@mui/icons-material/PhoneIphone';
import api, { downloadFile, errorMessage } from '../../lib/api';
import { useAuth } from '../../auth/AuthContext';
import { money } from '../../lib/agGrid';
import { formatDateTime } from '../../lib/format';
import { StatusChip } from './status';
import AuditHistory from '../../components/AuditHistory';
import ConfirmOrderDialog from './ConfirmOrderDialog';

function Field({ label, children }) {
  return (
    <Box>
      <Typography variant="caption" color="text.secondary">{label}</Typography>
      <Typography component="div">{children || '—'}</Typography>
    </Box>
  );
}

export default function SalesOrderDetail() {
  const { id } = useParams();
  const { can } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [order, setOrder] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [cancelling, setCancelling] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [toast, setToast] = useState(null);

  const load = useCallback(() => {
    api
      .get(`/sales-orders/${id}`)
      .then((res) => setOrder(res.data.salesOrder))
      .catch((err) => setLoadError(errorMessage(err, 'Could not load the order')));
  }, [id]);

  useEffect(load, [load]);

  // Coming from the form: say it was created, once.
  useEffect(() => {
    if (!location.state?.saved || !order) return;
    setToast({ severity: 'success', message: `${order.orderNumber} created - stock updated` });
    navigate(location.pathname, { replace: true, state: null });
  }, [location, order, navigate]);

  const cancelOrder = async () => {
    setBusy(true);
    try {
      const res = await api.post(`/sales-orders/${id}/cancel`, { reason });
      setOrder(res.data.salesOrder);
      setToast({ severity: 'success', message: `${res.data.salesOrder.orderNumber} cancelled - stock returned` });
    } catch (err) {
      if (err.response?.data?.salesOrder) setOrder(err.response.data.salesOrder);
      setToast({ severity: 'error', message: errorMessage(err, 'Could not cancel the order') });
    } finally {
      setBusy(false);
      setCancelling(false);
      setReason('');
    }
  };

  const rejectOrder = async () => {
    setBusy(true);
    try {
      const res = await api.post(`/sales-orders/${id}/reject`, { reason });
      setOrder(res.data.salesOrder);
      setToast({ severity: 'success', message: `${res.data.salesOrder.orderNumber} rejected - the customer sees the reason` });
    } catch (err) {
      if (err.response?.data?.salesOrder) setOrder(err.response.data.salesOrder);
      setToast({ severity: 'error', message: errorMessage(err, 'Could not reject the order') });
    } finally {
      setBusy(false);
      setRejecting(false);
      setReason('');
    }
  };

  const downloadInvoice = async () => {
    setDownloading(true);
    try {
      await downloadFile(`/sales-orders/${id}/invoice.pdf`, undefined, `invoice-${order.orderNumber}.pdf`);
    } catch (err) {
      setToast({ severity: 'error', message: errorMessage(err, 'Could not download the invoice') });
    } finally {
      setDownloading(false);
    }
  };

  if (loadError) {
    return (
      <Box>
        <Button component={RouterLink} to="/sales-orders" startIcon={<ArrowBackIcon />} sx={{ mb: 2 }}>Sales orders</Button>
        <Alert severity="error">{loadError}</Alert>
      </Box>
    );
  }
  if (!order) return <Skeleton variant="rounded" height={420} />;

  const canCancel = order.status === 'completed' && can('sales_orders.cancel');
  const canDecide = order.status === 'pending' && can('sales_orders.create');
  // Pending and rejected orders never shipped, so they have no warehouse and no invoice.
  const hasInvoice = Boolean(order.warehouse);
  const seller = order.createdBy ?? order.confirmedBy;

  return (
    <Box sx={{ maxWidth: 1100 }}>
      <Button component={RouterLink} to="/sales-orders" startIcon={<ArrowBackIcon />} sx={{ mb: 1 }}>Sales orders</Button>

      <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 2, mb: 3 }}>
        <Typography variant="h5" fontWeight={700} sx={{ fontFamily: 'monospace' }}>{order.orderNumber}</Typography>
        <StatusChip status={order.status} size="medium" />
        <Box sx={{ flexGrow: 1 }} />
        {canCancel && <Button color="error" startIcon={<CloseIcon />} onClick={() => setCancelling(true)}>Cancel order</Button>}
        {canDecide && (
          <>
            <Button color="error" startIcon={<CloseIcon />} onClick={() => setRejecting(true)}>Reject</Button>
            <Button variant="contained" color="success" startIcon={<CheckIcon />} onClick={() => setConfirming(true)}>Confirm</Button>
          </>
        )}
        {hasInvoice && (
          <Button variant="contained" startIcon={<PictureAsPdfIcon />} onClick={downloadInvoice} disabled={downloading}>
            {downloading ? 'Preparing...' : 'Download invoice'}
          </Button>
        )}
      </Box>

      {order.status === 'pending' && (
        <Alert severity="warning" icon={<PhoneIphoneIcon />} sx={{ mb: 3 }}>
          Sent from the customer app by {order.sentBy?.name} on {formatDateTime(order.sentBy?.at)}. No stock has been taken yet:
          {canDecide ? ' confirm it to pick the warehouse and take the stock, or reject it with a reason the customer will see.' : ' it waits for someone to confirm it.'}
        </Alert>
      )}
      {order.status === 'rejected' && (
        <Alert severity="info" sx={{ mb: 3 }}>
          Rejected by {order.cancelledBy?.name} on {formatDateTime(order.cancelledAt)}: {order.cancelReason}. No stock was taken.
        </Alert>
      )}
      {order.status === 'cancelled' && (
        <Alert severity="error" sx={{ mb: 3 }}>
          {order.cancelledBy
            ? `Cancelled by ${order.cancelledBy.name} on ${formatDateTime(order.cancelledAt)}: ${order.cancelReason}.`
            : `Cancelled by the customer in the app on ${formatDateTime(order.cancelledAt)}.`}
          {order.warehouse ? ` The stock was returned to ${order.warehouse.name}.` : ' No stock had been taken.'}
        </Alert>
      )}

      <Grid container spacing={3}>
        <Grid size={{ xs: 12, md: 8 }}>
          <Card>
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell>Product</TableCell>
                  <TableCell align="center">Quantity</TableCell>
                  <TableCell align="right">Unit price</TableCell>
                  <TableCell align="right">Line total</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {order.items.map((item) => (
                  <TableRow key={item.id}>
                    <TableCell>
                      <Typography sx={{ fontFamily: 'monospace', fontSize: 12 }}>{item.sku}</Typography>
                      <Typography variant="body2">{item.name}</Typography>
                    </TableCell>
                    <TableCell align="center">{item.quantity.toLocaleString()} {item.unit}</TableCell>
                    <TableCell align="right">{money.format(item.unitPrice)}</TableCell>
                    <TableCell align="right">{money.format(item.lineTotal)}</TableCell>
                  </TableRow>
                ))}
                <TableRow>
                  <TableCell colSpan={3} align="right" sx={{ color: 'text.secondary' }}>Subtotal</TableCell>
                  <TableCell align="right">{money.format(order.subtotal)}</TableCell>
                </TableRow>
                {order.discount > 0 && (
                  <TableRow>
                    <TableCell colSpan={3} align="right" sx={{ color: 'text.secondary' }}>Discount</TableCell>
                    <TableCell align="right">-{money.format(order.discount)}</TableCell>
                  </TableRow>
                )}
                <TableRow>
                  <TableCell colSpan={3} align="right" sx={{ fontWeight: 700 }}>Total</TableCell>
                  <TableCell align="right" sx={{ fontWeight: 700, fontSize: 16 }}>{money.format(order.totalAmount)}</TableCell>
                </TableRow>
              </TableBody>
            </Table>
          </Card>
        </Grid>

        <Grid size={{ xs: 12, md: 4 }}>
          <Card>
            <CardContent>
              <Stack spacing={2}>
                <Field label="Customer">
                  {order.customer.name}
                  <Typography variant="body2" color="text.secondary">
                    {can('customers.view') ? (
                      <Link component={RouterLink} to={`/customers/${order.customer.id}`} underline="hover" fontWeight={600}
                        sx={{ fontFamily: 'monospace' }}>
                        {order.customer.code}
                      </Link>
                    ) : order.customer.code}
                    {[order.customer.contactName, order.customer.phone].filter(Boolean).map((part) => ` · ${part}`).join('')}
                  </Typography>
                </Field>
                <Field label="Shipped from">{order.warehouse?.name}</Field>
                <Field label={order.status === 'pending' || order.status === 'rejected' ? 'Sent' : 'Date'}>
                  {formatDateTime(order.status === 'pending' || order.status === 'rejected' ? order.createdAt : order.orderDate)}
                </Field>
                {order.sentBy && <Field label="Sent from the customer app by">{order.sentBy.name}</Field>}
                <Field label={order.sentBy ? 'Confirmed by' : 'Sold by'}>
                  {seller && `${seller.name}${order.sentBy && order.confirmedBy ? ` on ${formatDateTime(order.confirmedBy.at)}` : ''}`}
                </Field>
                <Field label="Note">{order.note}</Field>
              </Stack>
            </CardContent>
          </Card>
          <Box sx={{ mt: 3 }}>
            <AuditHistory entity="sales_order" entityId={order.id} reloadKey={order.status} />
          </Box>
        </Grid>
      </Grid>

      <Dialog open={cancelling} onClose={busy ? undefined : () => setCancelling(false)} maxWidth="xs" fullWidth>
        <DialogTitle>Cancel order?</DialogTitle>
        <DialogContent>
          <DialogContentText>
            {order.orderNumber} will be cancelled and its {order.unitCount.toLocaleString()} unit{order.unitCount === 1 ? '' : 's'} returned
            to {order.warehouse?.name}. This can't be undone.
          </DialogContentText>
          <TextField label="Reason" value={reason} onChange={(e) => setReason(e.target.value)} required autoFocus fullWidth
            multiline minRows={2} sx={{ mt: 2 }} inputProps={{ maxLength: 255 }} />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setCancelling(false)} disabled={busy}>Back</Button>
          <Button variant="contained" color="error" onClick={cancelOrder} disabled={busy || !reason.trim()}>
            {busy ? 'Cancelling...' : 'Cancel order'}
          </Button>
        </DialogActions>
      </Dialog>

      {canDecide && (
        <ConfirmOrderDialog
          order={order}
          open={confirming}
          onClose={() => setConfirming(false)}
          onConfirmed={(saved, { stale } = {}) => {
            setOrder(saved);
            if (stale) return;
            setConfirming(false);
            setToast({ severity: 'success', message: `${saved.orderNumber} confirmed - stock updated` });
          }}
        />
      )}

      <Dialog open={rejecting} onClose={busy ? undefined : () => setRejecting(false)} maxWidth="xs" fullWidth>
        <DialogTitle>Reject order?</DialogTitle>
        <DialogContent>
          <DialogContentText>
            {order.orderNumber} won't be filled. The customer sees it as rejected, with this reason.
          </DialogContentText>
          <TextField label="Reason for the customer" value={reason} onChange={(e) => setReason(e.target.value)} required autoFocus fullWidth
            multiline minRows={2} sx={{ mt: 2 }} inputProps={{ maxLength: 255 }} />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setRejecting(false)} disabled={busy}>Back</Button>
          <Button variant="contained" color="error" onClick={rejectOrder} disabled={busy || !reason.trim()}>
            {busy ? 'Rejecting...' : 'Reject order'}
          </Button>
        </DialogActions>
      </Dialog>

      <Snackbar
        open={Boolean(toast)}
        autoHideDuration={4000}
        onClose={() => setToast(null)}
        anchorOrigin={{ vertical: 'top', horizontal: 'center' }}
        // Just below the top bar instead of covering it.
        sx={{ top: { xs: 64, sm: 76 } }}
      >
        {toast ? <Alert severity={toast.severity} variant="filled" onClose={() => setToast(null)}>{toast.message}</Alert> : undefined}
      </Snackbar>
    </Box>
  );
}
