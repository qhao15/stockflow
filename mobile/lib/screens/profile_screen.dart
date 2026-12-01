import 'package:material_ui/material_ui.dart';
import 'package:provider/provider.dart';

import '../api/api_client.dart';
import '../api/models.dart';
import '../state/auth_state.dart';
import '../widgets/common.dart';

// Who is signed in, the customer's contact details (they can change them), the
// password, and signing out.
class ProfileScreen extends StatefulWidget {
  const ProfileScreen({super.key});

  @override
  State<ProfileScreen> createState() => _ProfileScreenState();
}

class _ProfileScreenState extends State<ProfileScreen> {
  final _form = GlobalKey<FormState>();
  final _fields = {
    'contactName': TextEditingController(),
    'email': TextEditingController(),
    'phone': TextEditingController(),
    'city': TextEditingController(),
    'address': TextEditingController(),
  };
  Profile? _profile;
  Object? _error;
  bool _saving = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    for (final c in _fields.values) {
      c.dispose();
    }
    super.dispose();
  }

  void _show(Profile p) {
    _profile = p;
    _fields['contactName']!.text = p.contactName ?? '';
    _fields['email']!.text = p.email ?? '';
    _fields['phone']!.text = p.phone ?? '';
    _fields['city']!.text = p.city ?? '';
    _fields['address']!.text = p.address ?? '';
  }

  Future<void> _load() async {
    setState(() => _error = null);
    try {
      final data = await context.read<ApiClient>().get('/customer/profile');
      if (mounted) setState(() => _show(Profile.fromJson(data['customer'] as Map<String, dynamic>)));
    } catch (e) {
      if (mounted) setState(() => _error = e);
    }
  }

  Future<void> _save() async {
    if (!_form.currentState!.validate()) return;
    setState(() => _saving = true);
    try {
      final data = await context.read<ApiClient>().patch('/customer/profile', body: {
        for (final entry in _fields.entries) entry.key: entry.value.text.trim(),
      });
      if (!mounted) return;
      setState(() => _show(Profile.fromJson(data['customer'] as Map<String, dynamic>)));
      showMessage(context, 'Contact details saved');
    } on ApiException catch (e) {
      if (mounted) showMessage(context, e.message, error: true);
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  Future<void> _signOut() async {
    final sure = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('Sign out?'),
        content: const Text('Your cart will be emptied.'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context, false), child: const Text('Stay')),
          FilledButton(onPressed: () => Navigator.pop(context, true), child: const Text('Sign out')),
        ],
      ),
    );
    if (sure == true && mounted) await context.read<AuthState>().signOut();
  }

  Widget _field(String key, String label, {TextInputType? type, String? Function(String)? check, int maxLength = 100}) => Padding(
        padding: const EdgeInsets.only(bottom: 12),
        child: TextFormField(
          controller: _fields[key],
          keyboardType: type,
          maxLength: maxLength,
          validator: (v) => check?.call((v ?? '').trim()),
          decoration: InputDecoration(labelText: label, border: const OutlineInputBorder(), counterText: ''),
        ),
      );

  @override
  Widget build(BuildContext context) {
    final account = context.watch<AuthState>().account;
    final profile = _profile;
    return Scaffold(
      appBar: AppBar(title: const Text('Profile'), actions: const [AssistantButton()]),
      body: _error != null
          ? ErrorView(error: _error!, onRetry: _load)
          : profile == null
              ? const LoadingView()
              : ListView(
                  padding: const EdgeInsets.all(16),
                  children: [
                    Card(
                      child: ListTile(
                        leading: const CircleAvatar(child: Icon(Icons.person_outline)),
                        title: Text(account?.name ?? ''),
                        subtitle: Text('${account?.email ?? ''}\n${profile.name} · ${profile.code}'),
                        isThreeLine: true,
                      ),
                    ),
                    const SizedBox(height: 16),
                    Text('Contact details', style: Theme.of(context).textTheme.titleMedium),
                    Text('The name and code can only be changed by StockFlow.', style: Theme.of(context).textTheme.bodySmall),
                    const SizedBox(height: 12),
                    Form(
                      key: _form,
                      child: Column(
                        children: [
                          _field('contactName', 'Contact person'),
                          _field('email', 'Email', type: TextInputType.emailAddress, maxLength: 255,
                              check: (v) => v.isEmpty || RegExp(r'^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$').hasMatch(v) ? null : 'Enter a valid email'),
                          _field('phone', 'Phone', type: TextInputType.phone, maxLength: 30,
                              check: (v) => v.isEmpty || RegExp(r'^\+?[\d\s().-]{6,30}$').hasMatch(v) ? null : 'Digits, spaces and + - ( ) only'),
                          _field('city', 'City'),
                          _field('address', 'Address', maxLength: 255),
                        ],
                      ),
                    ),
                    FilledButton(onPressed: _saving ? null : _save, child: Text(_saving ? 'Saving...' : 'Save contact details')),
                    const SizedBox(height: 24),
                    const Divider(),
                    ListTile(
                      leading: const Icon(Icons.lock_outline),
                      title: const Text('Change password'),
                      onTap: () => showDialog<void>(context: context, builder: (_) => const _PasswordDialog()),
                    ),
                    ListTile(
                      leading: Icon(Icons.logout, color: Theme.of(context).colorScheme.error),
                      title: Text('Sign out', style: TextStyle(color: Theme.of(context).colorScheme.error)),
                      onTap: _signOut,
                    ),
                  ],
                ),
    );
  }
}

// Other phones and browsers signed in with this login are signed out; this one stays signed in.
class _PasswordDialog extends StatefulWidget {
  const _PasswordDialog();

  @override
  State<_PasswordDialog> createState() => _PasswordDialogState();
}

class _PasswordDialogState extends State<_PasswordDialog> {
  final _form = GlobalKey<FormState>();
  final _current = TextEditingController();
  final _next = TextEditingController();
  final _repeat = TextEditingController();
  bool _busy = false;
  String? _error;

  @override
  void dispose() {
    for (final c in [_current, _next, _repeat]) {
      c.dispose();
    }
    super.dispose();
  }

  Future<void> _submit() async {
    if (!_form.currentState!.validate()) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final auth = context.read<AuthState>();
      final data = await auth.api.post('/customer/profile/password', body: {'currentPassword': _current.text, 'newPassword': _next.text});
      await auth.useSession(data);
      if (!mounted) return;
      Navigator.pop(context);
      showMessage(context, 'Password changed. Other devices were signed out.');
    } on ApiException catch (e) {
      if (mounted) setState(() => _error = e.message);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Widget _password(TextEditingController c, String label, String? Function(String) check) => Padding(
        padding: const EdgeInsets.only(bottom: 12),
        child: TextFormField(
          controller: c,
          obscureText: true,
          validator: (v) => check(v ?? ''),
          decoration: InputDecoration(labelText: label, border: const OutlineInputBorder()),
        ),
      );

  @override
  Widget build(BuildContext context) => AlertDialog(
        title: const Text('Change password'),
        content: Form(
          key: _form,
          child: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                _password(_current, 'Current password', (v) => v.isEmpty ? 'Enter your current password' : null),
                _password(_next, 'New password', (v) => v.length < 8 ? 'At least 8 characters' : null),
                _password(_repeat, 'Repeat the new password', (v) => v != _next.text ? "The passwords don't match" : null),
                if (_error != null) Text(_error!, style: TextStyle(color: Theme.of(context).colorScheme.error)),
              ],
            ),
          ),
        ),
        actions: [
          TextButton(onPressed: _busy ? null : () => Navigator.pop(context), child: const Text('Cancel')),
          FilledButton(onPressed: _busy ? null : _submit, child: Text(_busy ? 'Saving...' : 'Change')),
        ],
      );
}
