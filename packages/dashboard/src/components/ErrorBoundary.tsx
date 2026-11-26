import { Component, type ReactNode } from "react";
import { ErrorPage } from "../pages/ErrorPage";

interface Props {
  resetKey: string;
  children: ReactNode;
  fullPage?: boolean;
}

interface State {
  error: Error | null;
  key: string;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null, key: this.props.resetKey };

  static getDerivedStateFromError(error: unknown): Partial<State> {
    if (error instanceof Error) return { error };
    const message = typeof error === "string" ? error : "An unexpected application error occurred.";
    return { error: new Error(message) };
  }

  static getDerivedStateFromProps(props: Props, state: State): Partial<State> | null {
    return props.resetKey === state.key ? null : { error: null, key: props.resetKey };
  }

  render() {
    if (this.state.error === null) return this.props.children;
    const reset = () => this.setState({ error: null });
    const page = <ErrorPage message={this.state.error.message} onRetry={reset} onHome={reset} />;
    return this.props.fullPage ? <main className="min-h-dvh min-w-0 px-5 py-8 sm:px-8 sm:py-16">{page}</main> : page;
  }
}
