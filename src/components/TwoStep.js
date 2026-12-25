import React from "react";
import * as PropTypes from "prop-types";
import axios from "axios";
import Button from "@material-ui/core/Button";

/**
 * A second step for logging in, on the user's account page: a code from an authenticator app, asked for
 * after their link or password. Turning it on shows the secret for the app (as a QR code and as text) and
 * takes a first code to show the app has it; then ten recovery codes are shown, once. Turning it off takes
 * a code too.
 */
export default class TwoStep extends React.Component {

    static propTypes = {
        authToken: PropTypes.string.isRequired,
    };

    state = {
        status: null, // {on, recoveryCodes}, once it is known.
        setup: null, // {secret, uri, qr} while it is being turned on.
        codes: null, // The recovery codes, just after it was turned on.
        code: "",
        busy: false,
        failed: null,
    };

    render() {
        const {status, setup, codes, code, busy, failed} = this.state;
        if (!status) return null;

        const codeBox = (label, go, onEnter) => (
            <div className="remix-title">
                <input type="text" inputMode="text" autoComplete="one-time-code" maxLength={20} value={code}
                       aria-label="Code" placeholder="123456" spellCheck={false}
                       onChange={(e) => this.setState({code: e.target.value, failed: null})}
                       onKeyDown={(e) => {
                           if (e.key === "Enter" && code.trim()) onEnter();
                       }}/>
                <Button disabled={busy || !code.trim()} onClick={go}>{label}</Button>
            </div>
        );

        return (
            <div className="card track-info two-step">
                <h2>Two-step login</h2>
                {codes ?
                    <React.Fragment>
                        <p className="note">
                            It is on. These are your recovery codes: each one logs you in once if you ever lose your
                            authenticator app. <b>They are shown only now.</b> Keep them somewhere safe, away from
                            your phone.
                        </p>
                        <ul className="recovery-codes">
                            {codes.map((one) => <li key={one}><code>{one}</code></li>)}
                        </ul>
                        <div className="remix-title">
                            <Button onClick={() => this.setState({codes: null})}>I have saved them</Button>
                        </div>
                    </React.Fragment>
                    : setup ?
                        <React.Fragment>
                            <p className="note">
                                Scan this with an authenticator app (Aegis, Google Authenticator, 1Password and the
                                like), or type the key below into it. Then enter the six-digit code the app shows.
                            </p>
                            {setup.qr &&
                            <img className="two-step-qr" alt="A QR code of the key for your authenticator app"
                                 src={"data:image/svg+xml;charset=utf-8," + encodeURIComponent(setup.qr)}/>}
                            <p className="two-step-key"><code>{setup.secret.replace(/(.{4})(?=.)/g, "$1 ")}</code></p>
                            {codeBox("Turn on", () => this.enable(), () => this.enable())}
                            <div className="remix-title">
                                <Button disabled={busy} onClick={() => this.setState({setup: null, code: "", failed: null})}>Cancel</Button>
                            </div>
                        </React.Fragment>
                        : status.on ?
                            <React.Fragment>
                                <p className="note">
                                    On: logging in asks for a code from your authenticator app after your link or
                                    password. {status.recoveryCodes === 1 ? "1 recovery code is" : `${status.recoveryCodes} recovery codes are`} left.
                                    {status.recoveryCodes < 3 ? " To get a new set, turn it off and on again." : ""}
                                </p>
                                <p className="note">To turn it off, enter a code from the app, or a recovery code.</p>
                                {codeBox("Turn off", () => this.disable(), () => this.disable())}
                            </React.Fragment>
                            :
                            <React.Fragment>
                                <p className="note">
                                    Off. With it on, logging in also asks for a code from an authenticator app on
                                    your phone, so that your email alone is not enough to get into your account.
                                </p>
                                <div className="remix-title">
                                    <Button disabled={busy} onClick={() => this.begin()}>Set it up</Button>
                                </div>
                            </React.Fragment>}
                {failed && <p className="failed" role="alert">{failed}</p>}
            </div>
        );
    }

    componentDidMount() {
        this.read();
    }

    componentWillUnmount() {
        this.gone = true;
    }

    headers() {
        return {headers: {'Authorization': `Bearer ${this.props.authToken}`}};
    }

    async read() {
        try {
            const response = await axios.get('/api/me/otp', this.headers());
            if (!this.gone) this.setState({status: response.data});
        } catch (error) {
            // Left out of the page: the rest of the account does not depend on it.
        }
    }

    words(error) {
        const status = error.response && error.response.status;
        return status === 400 ? "That code is not right, or has been used. Codes change every half minute: try the one showing now."
            : status === 429 ? "Too many codes have been tried. Wait a quarter of an hour, then try again."
                : status === 409 ? "That has changed since this page was opened. Reload the page."
                    : "That could not be done. Try again in a moment.";
    }

    async send(path, body, then) {
        this.setState({busy: true, failed: null});
        try {
            const response = await axios.post(path, body, this.headers());
            if (this.gone) return;
            this.setState({busy: false, code: ""});
            then(response.data);
        } catch (error) {
            if (!this.gone) this.setState({busy: false, code: "", failed: this.words(error)});
        }
    }

    begin() {
        this.send('/api/me/otp/setup', {}, (setup) => this.setState({setup}));
    }

    enable() {
        this.send('/api/me/otp/enable', {code: this.state.code.trim()}, (answer) => {
            this.setState({setup: null, codes: answer.recoveryCodes, status: {on: true, recoveryCodes: answer.recoveryCodes.length}});
        });
    }

    disable() {
        this.send('/api/me/otp/disable', {code: this.state.code.trim()}, () => {
            this.setState({status: {on: false, recoveryCodes: 0}});
        });
    }
}
