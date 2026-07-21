import { Component, type ErrorInfo, type ReactNode } from "react";

interface Props {
  children: ReactNode;
}

interface State {
  error: Error | null;
}

export class AppErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("Uncaught application error", error, info.componentStack);
  }

  render() {
    if (!this.state.error) return this.props.children;

    return (
      <main className="flex min-h-screen items-center justify-center bg-background p-6 text-foreground">
        <section className="w-full max-w-lg rounded-lg border bg-card p-6 shadow-sm text-start">
          <h1 className="text-xl font-bold">تعذر تشغيل التطبيق / Application unavailable</h1>
          <p className="mt-3 text-sm text-muted-foreground">
            تحقق من الاتصال وإعدادات التشغيل، ثم أعد المحاولة. Check the connection and runtime configuration, then try again.
          </p>
          <pre className="mt-4 max-h-32 overflow-auto rounded-md bg-muted p-3 text-xs" dir="ltr">
            {this.state.error.message}
          </pre>
          <button
            type="button"
            className="mt-4 h-10 rounded-md bg-primary px-4 font-semibold text-primary-foreground"
            onClick={() => window.location.reload()}
          >
            إعادة المحاولة / Retry
          </button>
        </section>
      </main>
    );
  }
}

