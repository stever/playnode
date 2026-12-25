import React from "react";
import classNames from "classnames";
import BackIcon from "@material-ui/icons/ArrowBack";
import ForwardIcon from "@material-ui/icons/ArrowForward";

// Back and forward, as the browser's own buttons do them, for when the browser's buttons are not there:
// the styles show these only in full screen or where the site is installed as an app of its own.
// Where the browser says whether there is anywhere to go (the Navigation API), an arrow that leads nowhere
// is greyed; elsewhere both are always there to press.
export default class HistoryArrows extends React.Component {
    constructor(props) {
        super(props);
        this.state = this.read();
        this.changed = () => this.setState(this.read());
    }

    read() {
        const nav = window.navigation;
        if (!nav || typeof nav.canGoBack !== "boolean") return {back: true, forward: true};
        return {back: nav.canGoBack, forward: nav.canGoForward};
    }

    componentDidMount() {
        if (window.navigation && window.navigation.addEventListener) {
            window.navigation.addEventListener("currententrychange", this.changed);
        }
    }

    componentWillUnmount() {
        if (window.navigation && window.navigation.removeEventListener) {
            window.navigation.removeEventListener("currententrychange", this.changed);
        }
    }

    render() {
        return (
            <div className="site-history">
                <div className={classNames("icon-button", {off: !this.state.back})} role="button" title="Back"
                     onClick={() => window.history.back()}>
                    <BackIcon fontSize="small"/>
                </div>
                <div className={classNames("icon-button", {off: !this.state.forward})} role="button" title="Forward"
                     onClick={() => window.history.forward()}>
                    <ForwardIcon fontSize="small"/>
                </div>
            </div>
        );
    }
}
