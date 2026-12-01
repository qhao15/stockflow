import { useEffect, useState } from 'react';
import {
  Alert, Button, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle, InputAdornment, MenuItem,
  Table, TableBody, TableCell, TableHead, TableRow, TextField, Typography,
} from '@mui/material';
import api, { errorMessage } from '../../lib/api';
import { money } from '../../lib/agGrid';

// Confirming an order from the customer app: pick the warehouse it ships from (with what each
// warehouse has of every line), and maybe a discount. The stock is taken when it's confirmed.
export default function ConfirmOrderDialog({ order, open, onClose, onConfirmed }) {
  const [warehouses, setWarehouses] = useState(null);
  const [stock, setStock] = useState({}); // productId -> { warehouseId: quantity }
  const [warehouseId, setWarehouseId] = useState('');
  const [discount, setDiscount] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setError('');
    setDiscount('');
    Promise.all([
      api.get('/warehouses'),
      api.get('/stock', { params: { ids: order.items.map((i) => i.productId).join(','), limit: order.items.length } }),
    ])
      .then(([w, s]) => {
        const active = w.data.warehouses.filter((x) => x.isActive);
        const quantities = Object.fromEntries(s.data.rows.map((r) => [r.id, r.quantities]));
        setWarehouses(active);
        setStock(quantities);
        // The first warehouse that has every line, if there is one.
        const enough = active.find((x) => order.items.every((i) => (quantities[i.productId]?.[x.id] ?? 0) >= i.quantity));
        setWarehouseId(enough?.id ?? '');
      })
      .catch((err) => setError(errorMessage(err, 'Could not load the stock')));
  }, [open, order]);

  const has = (item) => (warehouseId ? stock[item.productId]?.[warehouseId] ?? 0 : null);
  const short = warehouseId ? order.items.filter((i) => has(i) < i.quantity) : [];

  const confirm = async () => {
    setBusy(true);
    setError('');
    try {
      const res = await api.post(`/sales-orders/${order.id}/confirm`, { warehouseId, discount: discount || 0 });
      onConfirmed(res.data.salesOrder);
    } catch (err) {
      setError(errorMessage(err, 'Could not confirm the order'));
      if (err.response?.data?.salesOrder) onConfirmed(err.response.data.salesOrder, { stale: true });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onClose={busy ? undefined : onClose} maxWidth="sm" fullWidth>
      <DialogTitle>Confirm {order.orderNumber}</DialogTitle>
      <DialogContent>
        <DialogContentText sx={{ mb: 2 }}>
          The goods are taken out of the warehouse you pick, and the customer sees the order as completed.
        </DialogContentText>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        <TextField
          select label="Ship from" value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)} fullWidth required
          disabled={!warehouses} sx={{ mb: 2 }}
        >
          {(warehouses ?? []).map((w) => <MenuItem key={w.id} value={w.id}>{w.name} ({w.code})</MenuItem>)}
        </TextField>
        <Table size="small" sx={{ mb: 2 }}>
          <TableHead>
            <TableRow>
              <TableCell>Product</TableCell>
              <TableCell align="center">Ordered</TableCell>
              <TableCell align="center">In this warehouse</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {order.items.map((item) => {
              const available = has(item);
              return (
                <TableRow key={item.id}>
                  <TableCell>
                    <Typography sx={{ fontFamily: 'monospace', fontSize: 12 }}>{item.sku}</Typography>
                    <Typography variant="body2">{item.name}</Typography>
                  </TableCell>
                  <TableCell align="center">{item.quantity.toLocaleString()}</TableCell>
                  <TableCell align="center" sx={{ color: available !== null && available < item.quantity ? 'error.main' : undefined, fontWeight: 600 }}>
                    {available === null ? '—' : available.toLocaleString()}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
        {short.length > 0 && (
          <Alert severity="warning" sx={{ mb: 2 }}>
            Not enough stock here for {short.map((i) => i.sku).join(', ')}. Pick another warehouse, or reject the order.
          </Alert>
        )}
        <TextField
          label="Discount (optional)" value={discount} onChange={(e) => setDiscount(e.target.value)} fullWidth
          inputProps={{ inputMode: 'decimal' }}
          InputProps={{ startAdornment: <InputAdornment position="start">$</InputAdornment> }}
          helperText={`Subtotal ${money.format(order.subtotal)}`}
        />
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>Back</Button>
        <Button variant="contained" color="success" onClick={confirm} disabled={busy || !warehouseId || short.length > 0}>
          {busy ? 'Confirming...' : 'Confirm order'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
