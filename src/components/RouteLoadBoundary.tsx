import { Component, type ReactNode } from "react";
import { useUiText } from "@/lib/i18n/ui";

type Props = {
  route: string;
  children: ReactNode;
};

function RouteLoadError() {
  const ui = useUiText();
  return (
    <div className="mx-auto max-w-lg px-4 py-12 text-center">
      <p className="mb-4 text-foreground" role="alert">
        {ui("This page could not load.")}
      </p>
      <button
        type="button"
        className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
        onClick={() => window.location.reload()}
      >
        {ui("Refresh")}
      </button>
    </div>
  );
}

/** A missing lazy chunk must leave the app shell and other routes usable. */
export class RouteLoadBoundary extends Component<Props> {
  state = { route: this.props.route, failed: false };

  static getDerivedStateFromProps({ route }: Props, state: { route: string }) {
    return route === state.route ? null : { route, failed: false };
  }

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    return this.state.failed ? <RouteLoadError /> : this.props.children;
  }
}
