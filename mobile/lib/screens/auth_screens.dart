import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:provider/provider.dart';

import '../api/api_client.dart';
import '../state/auth_state.dart';
import '../widgets/common.dart';

// While a saved sign-in is checked, or when the server can't be reached to check it.
class StartScreen extends StatelessWidget {
  const StartScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final auth = context.watch<AuthState>();
    return Scaffold(
      body: SafeArea(
        child: auth.status == AuthStatus.offline
            ? ErrorView(error: ApiException(ApiClient.offlineMessage, offline: true), onRetry: auth.restore)
            : const LoadingView(),
      ),
    );
  }
}

class _Logo extends StatelessWidget {
  const _Logo();

  @override
  Widget build(BuildContext context) {
    return Column(
      children: [
        Image.asset('assets/icon/icon.png', width: 88, height: 88, semanticLabel: 'StockFlow logo'),
        const SizedBox(height: 16),
        Text('StockFlow', style: Theme.of(context).textTheme.headlineMedium?.copyWith(fontWeight: FontWeight.w700)),
      ],
    );
  }
}

class WelcomeScreen extends StatelessWidget {
  const WelcomeScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final notice = context.watch<AuthState>().notice;
    return Scaffold(
      body: SafeArea(
        child: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.all(24),
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 420),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  const _Logo(),
                  const SizedBox(height: 12),
                  Text(
                    'Browse our products, send orders and follow them, any time.',
                    textAlign: TextAlign.center,
                    style: TextStyle(color: Theme.of(context).colorScheme.onSurfaceVariant),
                  ),
                  if (notice != null) ...[
                    const SizedBox(height: 20),
                    Card(
                      color: Theme.of(context).colorScheme.secondaryContainer,
                      child: Padding(padding: const EdgeInsets.all(12), child: Text(notice, textAlign: TextAlign.center)),
                    ),
                  ],
                  const SizedBox(height: 32),
                  FilledButton(onPressed: () => context.push('/sign-in'), child: const Text('Sign in')),
                  const SizedBox(height: 12),
                  OutlinedButton(onPressed: () => context.push('/invite'), child: const Text('I have an invite code')),
                  const SizedBox(height: 24),
                  Text(
                    "No account yet? Ask your contact at StockFlow for an invite code.",
                    textAlign: TextAlign.center,
                    style: Theme.of(context).textTheme.bodySmall,
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

// The frame of the two sign-in forms: a title, the fields, an error and the button.
class _FormPage extends StatelessWidget {
  const _FormPage({required this.title, required this.formKey, required this.children});

  final String title;
  final GlobalKey<FormState> formKey;
  final List<Widget> children;

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: Text(title)),
        body: SafeArea(
          child: Center(
            child: SingleChildScrollView(
              padding: const EdgeInsets.all(24),
              child: ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 420),
                child: Form(
                  key: formKey,
                  child: AutofillGroup(child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: children)),
                ),
              ),
            ),
          ),
        ),
      );
}

String? _validateEmail(String? value) {
  final text = value?.trim() ?? '';
  if (text.isEmpty) return 'Enter your email';
  return RegExp(r'^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$').hasMatch(text) ? null : 'Enter a valid email';
}

class _PasswordField extends StatefulWidget {
  const _PasswordField({required this.controller, required this.label, this.validator, this.newPassword = false, this.onSubmitted});

  final TextEditingController controller;
  final String label;
  final FormFieldValidator<String>? validator;
  final bool newPassword;
  final VoidCallback? onSubmitted;

  @override
  State<_PasswordField> createState() => _PasswordFieldState();
}

class _PasswordFieldState extends State<_PasswordField> {
  bool _hidden = true;

  @override
  Widget build(BuildContext context) => TextFormField(
        controller: widget.controller,
        obscureText: _hidden,
        autofillHints: [widget.newPassword ? AutofillHints.newPassword : AutofillHints.password],
        textInputAction: widget.onSubmitted == null ? TextInputAction.next : TextInputAction.done,
        onFieldSubmitted: widget.onSubmitted == null ? null : (_) => widget.onSubmitted!(),
        validator: widget.validator ?? (v) => (v ?? '').isEmpty ? 'Enter your password' : null,
        decoration: InputDecoration(
          labelText: widget.label,
          border: const OutlineInputBorder(),
          suffixIcon: IconButton(
            tooltip: _hidden ? 'Show password' : 'Hide password',
            icon: Icon(_hidden ? Icons.visibility_outlined : Icons.visibility_off_outlined),
            onPressed: () => setState(() => _hidden = !_hidden),
          ),
        ),
      );
}

class _ErrorText extends StatelessWidget {
  const _ErrorText(this.text);

  final String? text;

  @override
  Widget build(BuildContext context) => text == null
      ? const SizedBox.shrink()
      : Padding(
          padding: const EdgeInsets.only(bottom: 16),
          child: Text(text!, style: TextStyle(color: Theme.of(context).colorScheme.error)),
        );
}

class SignInScreen extends StatefulWidget {
  const SignInScreen({super.key});

  @override
  State<SignInScreen> createState() => _SignInScreenState();
}

class _SignInScreenState extends State<SignInScreen> {
  final _form = GlobalKey<FormState>();
  final _email = TextEditingController();
  final _password = TextEditingController();
  bool _busy = false;
  String? _error;

  @override
  void dispose() {
    _email.dispose();
    _password.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (_busy || !_form.currentState!.validate()) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      // Signed in: the router moves on to the products by itself.
      await context.read<AuthState>().signIn(_email.text, _password.text);
    } on ApiException catch (e) {
      if (mounted) setState(() => _error = e.message);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => _FormPage(
        title: 'Sign in',
        formKey: _form,
        children: [
          TextFormField(
            controller: _email,
            keyboardType: TextInputType.emailAddress,
            autofillHints: const [AutofillHints.email],
            textInputAction: TextInputAction.next,
            validator: _validateEmail,
            decoration: const InputDecoration(labelText: 'Email', border: OutlineInputBorder()),
          ),
          const SizedBox(height: 16),
          _PasswordField(controller: _password, label: 'Password', onSubmitted: _submit),
          const SizedBox(height: 16),
          _ErrorText(_error),
          FilledButton(onPressed: _busy ? null : _submit, child: Text(_busy ? 'Signing in...' : 'Sign in')),
          const SizedBox(height: 24),
          Text(
            'Forgot your password? Ask your contact at StockFlow for a new code, then choose "I have an invite code".',
            textAlign: TextAlign.center,
            style: Theme.of(context).textTheme.bodySmall,
          ),
          TextButton(onPressed: () => context.pushReplacement('/invite'), child: const Text('I have a code')),
        ],
      );
}

class AcceptInviteScreen extends StatefulWidget {
  const AcceptInviteScreen({super.key});

  @override
  State<AcceptInviteScreen> createState() => _AcceptInviteScreenState();
}

class _AcceptInviteScreenState extends State<AcceptInviteScreen> {
  final _form = GlobalKey<FormState>();
  final _email = TextEditingController();
  final _code = TextEditingController();
  final _password = TextEditingController();
  final _repeat = TextEditingController();
  bool _busy = false;
  String? _error;

  @override
  void dispose() {
    for (final c in [_email, _code, _password, _repeat]) {
      c.dispose();
    }
    super.dispose();
  }

  Future<void> _submit() async {
    if (_busy || !_form.currentState!.validate()) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await context.read<AuthState>().acceptInvite(_email.text, _code.text, _password.text);
    } on ApiException catch (e) {
      if (mounted) setState(() => _error = e.message);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => _FormPage(
        title: 'Set your password',
        formKey: _form,
        children: [
          Text(
            'Enter the code you got from StockFlow and choose your password. A code works once, for 7 days.',
            style: Theme.of(context).textTheme.bodyMedium,
          ),
          const SizedBox(height: 20),
          TextFormField(
            controller: _email,
            keyboardType: TextInputType.emailAddress,
            autofillHints: const [AutofillHints.email],
            textInputAction: TextInputAction.next,
            validator: _validateEmail,
            decoration: const InputDecoration(labelText: 'Email', helperText: 'The email the code was made for', border: OutlineInputBorder()),
          ),
          const SizedBox(height: 16),
          TextFormField(
            controller: _code,
            textCapitalization: TextCapitalization.characters,
            autocorrect: false,
            textInputAction: TextInputAction.next,
            validator: (v) => (v ?? '').trim().isEmpty ? 'Enter the code' : null,
            decoration: const InputDecoration(labelText: 'Code', hintText: 'K7QM-4XPA-2C', border: OutlineInputBorder()),
          ),
          const SizedBox(height: 16),
          _PasswordField(
            controller: _password,
            label: 'New password',
            newPassword: true,
            validator: (v) => (v ?? '').length < 8 ? 'At least 8 characters' : null,
          ),
          const SizedBox(height: 16),
          _PasswordField(
            controller: _repeat,
            label: 'Repeat the password',
            newPassword: true,
            validator: (v) => v != _password.text ? "The passwords don't match" : null,
            onSubmitted: _submit,
          ),
          const SizedBox(height: 16),
          _ErrorText(_error),
          FilledButton(onPressed: _busy ? null : _submit, child: Text(_busy ? 'Saving...' : 'Set password and sign in')),
        ],
      );
}
