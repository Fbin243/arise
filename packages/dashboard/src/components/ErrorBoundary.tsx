import { Component, type ReactNode } from "react";
import { button } from "../ui";

interface Props {
  resetKey: string;
  children: ReactNode;
}

interface State {
  error: Error | null;
  key: string;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null, key: this.props.resetKey };

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error };
  }

  static getDerivedStateFromProps(props: Props, state: State): Partial<State> | null {
    return props.resetKey === state.key ? null : { error: null, key: props.resetKey };
  }

  render() {
    if (this.state.error === null) return this.props.children;
    return (
      <div role="alert" className="flex max-w-xl flex-col gap-3 border border-bad p-5">
        <h1 className="font-display text-xl font-semibold text-bad">This page failed to render</h1>
        <p className="text-md text-muted wrap-anywhere">{this.state.error.message}</p>
        <div className="flex gap-2">
          <button type="button" className={button} onClick={() => this.setState({ error: null })}>
            Try again
          </button>
          <button type="button" className={button} onClick={() => window.location.reload()}>
            Reload
          </button>
        </div>
      </div>
    );
  }
}
