import { Component, type MouseEvent, type ReactNode } from "react";
import { failedEditorRoute } from "@/lib/editor-entry";
import { releaseEntryScreen } from "./entry/entry-screen";
import { useUiText } from "@/lib/i18n/ui";
import { isExportModuleUnavailable as isModuleUnavailable } from "@/lib/export-recovery";

type Props = {
  route: string;
  children: ReactNode;
  onModuleError?: (error: unknown) => void;
  savedEditorRetry?: () => string | undefined;
};

function RouteLoadError({ freshTab, recheck }: { freshTab?: string; recheck?: () => boolean }) {
  const ui = useUiText();
  const guard = (event: MouseEvent<HTMLAnchorElement>) => {
    if (recheck && !recheck()) event.preventDefault();
  };
  const action =
    "inline-block rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary";
  return (
    <div className="mx-auto max-w-lg px-4 py-12 text-center">
      <p className="mb-4 text-foreground" role="alert">
        {ui("This page could not load.")}
      </p>
      {freshTab ? (
        <a
          className={action}
          href={freshTab}
          target="_blank"
          rel="noopener noreferrer"
          onClick={guard}
          onAuxClick={guard}
        >
          {ui("Try in a new tab")}
        </a>
      ) : (
        <button
          type="button"
          className={action}
          onClick={() => window.location.reload()}
        >
          {ui("Refresh")}
        </button>
      )}
    </div>
  );
}

/** A missing lazy chunk must leave the app shell and other routes usable. */
export class RouteLoadBoundary extends Component<Props> {
  state = {
    route: this.props.route, failed: false, freshTab: false,
    fromAnalyzer: false, editorRoute: undefined as string | undefined,
  };

  static getDerivedStateFromProps({ route }: Props, state: { route: string }) {
    return route === state.route
      ? null
      : {
          route, failed: false, freshTab: false, editorRoute: undefined,
          fromAnalyzer: state.route.split("?")[0] === "/dashboard/analyze",
        };
  }

  static getDerivedStateFromError(error: unknown) {
    return {
      failed: true, freshTab: isModuleUnavailable(error),
      editorRoute: failedEditorRoute(error),
    };
  }

  componentDidCatch(error: unknown) {
    releaseEntryScreen();
    if (isModuleUnavailable(error)) this.props.onModuleError?.(error);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    // Only the read-only report views may reuse the URL. Avoid replaying an import, sign-in,
    // checkout or any other route with work attached to its URL.
    const path = this.props.route.split("?")[0].replace(/\/$/, "");
    const report =
      path === "/dashboard/analytics" || path === "/dashboard/coaching";
    const location =
      typeof window !== "undefined" ? window.location : undefined;
    const retry = this.state.fromAnalyzer && this.state.editorRoute === this.props.route
      ? this.props.savedEditorRetry : undefined;
    const freshTab =
      this.state.freshTab &&
      report &&
      location?.hash.split("#")[1] === this.props.route
        ? location.href
        : retry?.();
    const recheck = retry ? () => {
      if (retry() === freshTab) return true;
      this.setState({ editorRoute: undefined });
      return false;
    } : undefined;
    return <RouteLoadError freshTab={freshTab} recheck={recheck} />;
  }
}
