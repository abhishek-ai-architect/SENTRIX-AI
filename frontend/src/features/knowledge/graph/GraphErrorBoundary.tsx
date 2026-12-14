import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface State {
  error: Error | null;
  attempt: number;
}

/**
 * Contains a rendering failure of the graph canvas to the canvas area, so a chart-library
 * error never replaces the whole application with the router's error screen.
 */
export class GraphErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  state: State = { error: null, attempt: 0 };

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error };
  }

  componentDidCatch(error: Error) {
    console.error('Knowledge graph canvas failed to render', error);
  }

  private retry = () => this.setState((s) => ({ error: null, attempt: s.attempt + 1 }));

  render() {
    if (this.state.error) {
      return (
        <div role="alert" className="absolute inset-0 flex flex-col items-center justify-center gap-3 text-center px-6">
          <AlertTriangle className="w-8 h-8 text-amber-400" />
          <p className="text-sm text-neutral-200">The graph view hit a rendering error.</p>
          <p className="text-xs text-neutral-500 max-w-sm">{this.state.error.message}</p>
          <button
            type="button"
            onClick={this.retry}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-indigo-300 bg-indigo-500/10 border border-indigo-500/30 hover:bg-indigo-500/20"
          >
            <RotateCcw className="w-3.5 h-3.5" /> Reload graph
          </button>
        </div>
      );
    }
    return <React.Fragment key={this.state.attempt}>{this.props.children}</React.Fragment>;
  }
}
