import React from "react";

// https://reactjs.org/docs/error-boundaries.html

/*
NOTE A class component becomes an error boundary if it defines either (or both)
of the lifecycle methods static getDerivedStateFromError() or componentDidCatch().
Use static getDerivedStateFromError() to render a fallback UI after an error has
been thrown. Use componentDidCatch() to log error information.
*/

class ErrorBoundary extends React.Component {

    state = {
        hasError: false
    };

    render() {
        return !this.state.hasError
            ? this.props.children
            : <React.Fragment/>;
    }

    static getDerivedStateFromError(error) {
        console.debug('error', error);
        return {hasError: true};
    }

    componentDidCatch(error, info) {
        console.error(error, info);
    }
}

export default ErrorBoundary;