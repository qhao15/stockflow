import 'package:go_router/go_router.dart';
import 'package:intl/intl.dart';
import 'package:material_ui/material_ui.dart';

import '../api/api_client.dart';
import '../api/models.dart';

// Money and dates, the same way as the web app (US dollars).
final money = NumberFormat.currency(locale: 'en_US', symbol: r'$');
final _dateTime = DateFormat('d MMM y, HH:mm', 'en_US');
String formatDateTime(DateTime? value) => value == null ? '' : _dateTime.format(value);

void showMessage(BuildContext context, String text, {bool error = false}) {
  final scheme = Theme.of(context).colorScheme;
  ScaffoldMessenger.of(context)
    ..hideCurrentSnackBar()
    ..showSnackBar(SnackBar(
      content: Text(text),
      backgroundColor: error ? scheme.error : null,
      behavior: SnackBarBehavior.floating,
    ));
}

// The robot button in the top bar of the tabs: opens the assistant over them, so Back returns.
class AssistantButton extends StatelessWidget {
  const AssistantButton({super.key});

  @override
  Widget build(BuildContext context) => IconButton(
        tooltip: 'Assistant',
        icon: const Icon(Icons.smart_toy_outlined),
        onPressed: () => context.push('/assistant'),
      );
}

class LoadingView extends StatelessWidget {
  const LoadingView({super.key});

  @override
  Widget build(BuildContext context) => const Center(child: CircularProgressIndicator());
}

// An icon, a title and a sentence, with an optional button: empty lists, errors.
class MessageView extends StatelessWidget {
  const MessageView({super.key, required this.icon, required this.title, this.message, this.actionLabel, this.onAction});

  final IconData icon;
  final String title;
  final String? message;
  final String? actionLabel;
  final VoidCallback? onAction;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Center(
      child: SingleChildScrollView(
        padding: const EdgeInsets.all(32),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(icon, size: 56, color: theme.colorScheme.outline),
            const SizedBox(height: 16),
            Text(title, style: theme.textTheme.titleMedium, textAlign: TextAlign.center),
            if (message != null) ...[
              const SizedBox(height: 8),
              Text(message!, style: theme.textTheme.bodyMedium?.copyWith(color: theme.colorScheme.onSurfaceVariant), textAlign: TextAlign.center),
            ],
            if (actionLabel != null && onAction != null) ...[
              const SizedBox(height: 20),
              FilledButton.tonal(onPressed: onAction, child: Text(actionLabel!)),
            ],
          ],
        ),
      ),
    );
  }
}

// A failed load, with Retry. "Can't reach the server" gets its own icon.
class ErrorView extends StatelessWidget {
  const ErrorView({super.key, required this.error, required this.onRetry});

  final Object error;
  final VoidCallback onRetry;

  @override
  Widget build(BuildContext context) {
    final offline = error is ApiException && (error as ApiException).offline;
    return MessageView(
      icon: offline ? Icons.cloud_off : Icons.error_outline,
      title: offline ? "Can't reach the server" : 'Something went wrong',
      message: offline ? 'Check your connection and try again.' : '$error',
      actionLabel: 'Retry',
      onAction: onRetry,
    );
  }
}

class _Tag extends StatelessWidget {
  const _Tag(this.label, this.color);

  final String label;
  final Color color;

  @override
  Widget build(BuildContext context) => Container(
        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
        decoration: BoxDecoration(
          color: color.withValues(alpha: 0.12),
          borderRadius: BorderRadius.circular(12),
          border: Border.all(color: color.withValues(alpha: 0.5)),
        ),
        child: Text(label, style: TextStyle(color: color, fontSize: 12, fontWeight: FontWeight.w600)),
      );
}

class AvailabilityTag extends StatelessWidget {
  const AvailabilityTag(this.availability, {super.key});

  final Availability availability;

  @override
  Widget build(BuildContext context) => _Tag(availability.label, switch (availability) {
        Availability.inStock => Colors.green.shade700,
        Availability.low => Colors.orange.shade800,
        Availability.outOfStock => Colors.red.shade700,
      });
}

const _statusLabels = {'pending': 'Pending', 'completed': 'Completed', 'rejected': 'Rejected', 'cancelled': 'Cancelled'};
String statusLabel(String status) => _statusLabels[status] ?? status;

class StatusTag extends StatelessWidget {
  const StatusTag(this.status, {super.key});

  final String status;

  @override
  Widget build(BuildContext context) => _Tag(statusLabel(status), switch (status) {
        'pending' => Colors.orange.shade800,
        'completed' => Colors.green.shade700,
        'cancelled' => Colors.red.shade700,
        _ => Colors.blueGrey.shade600,
      });
}

// - 3 + for a quantity.
class QuantityStepper extends StatelessWidget {
  const QuantityStepper({super.key, required this.value, required this.onChanged, this.min = 1, this.max = 10000});

  final int value;
  final ValueChanged<int> onChanged;
  final int min;
  final int max;

  @override
  Widget build(BuildContext context) => Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          IconButton(
            tooltip: 'Less',
            onPressed: value > min ? () => onChanged(value - 1) : null,
            icon: const Icon(Icons.remove_circle_outline),
          ),
          SizedBox(width: 36, child: Text('$value', textAlign: TextAlign.center, style: const TextStyle(fontWeight: FontWeight.w600))),
          IconButton(
            tooltip: 'More',
            onPressed: value < max ? () => onChanged(value + 1) : null,
            icon: const Icon(Icons.add_circle_outline),
          ),
        ],
      );
}
