import React from "react";
import Brightness4Icon from "@material-ui/icons/Brightness4";
import Brightness7Icon from "@material-ui/icons/Brightness7";
import {look, setLook} from "../siteTheme";

/**
 * The switch between the default theme's light look and its dark one, in the player's bar. It shows the look
 * it would change to. The stylesheet hides it while the page wears a site's theme, which has one look.
 */
export default class LookSwitch extends React.Component {

    state = {look: look()};

    again = () => this.setState({look: look()});

    render() {
        const next = this.state.look === "dark" ? "light" : "dark";
        const Icon = next === "dark" ? Brightness4Icon : Brightness7Icon;
        return (
            <div className="icon-button noselect look-switch" title={`Switch to the ${next} look`}
                 role="button" tabIndex={0} aria-label={`Switch to the ${next} look`}
                 onClick={() => setLook(next)}
                 onKeyDown={(e) => {
                     if (e.key === "Enter" || e.key === " ") {
                         e.preventDefault();
                         setLook(next);
                     }
                 }}>
                <Icon style={{width: "28px", height: "28px", marginRight: "12px"}}/>
            </div>
        );
    }

    componentDidMount() {
        window.addEventListener("playnode-theme", this.again);
    }

    componentWillUnmount() {
        window.removeEventListener("playnode-theme", this.again);
    }
}
