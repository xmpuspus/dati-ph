import { Component, type MouseEvent, type ReactNode } from "react";

type Props = { children: ReactNode; /** Another page gets a new chance. */ page?: string };

const reload = (e: MouseEvent) => {
  e.preventDefault();
  location.reload();
};

/** Shows a message in place of a page that stopped with an error. Without it, React leaves the screen black. */
export class Safe extends Component<Props, { broken: boolean }> {
  state = { broken: false };

  static getDerivedStateFromError = () => ({ broken: true });

  componentDidUpdate(before: Props) {
    if (this.state.broken && before.page !== this.props.page) this.setState({ broken: false });
  }

  render() {
    if (!this.state.broken) return this.props.children;
    return (
      <main className="about">
        <h1>This page stopped working</h1>
        <p>
          <a href={location.href} onClick={reload}>
            Load the page again
          </a>
        </p>
      </main>
    );
  }
}
