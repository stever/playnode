import React from "react";
import * as PropTypes from "prop-types";
import {withRouter} from "react-router-dom";
import Button from "@material-ui/core/Button";
import Dialog from "@material-ui/core/Dialog";
import DialogTitle from "@material-ui/core/DialogTitle";
import DialogContent from "@material-ui/core/DialogContent";
import DialogActions from "@material-ui/core/DialogActions";
import {anyUnsaved, setAsker} from "../unsaved";

// The question that is asked before something written and not saved is lost (see unsaved.js): on leaving a
// page, or closing a dialog, with something unsaved in it. One of these is on the page, always.
class UnsavedGuard extends React.Component {

    static propTypes = {
        history: PropTypes.object.isRequired, // withRouter
    };

    state = {
        open: false,
    };

    answers = []; // Whoever is waiting to hear.

    render() {
        return (
            <Dialog open={this.state.open} onClose={() => this.answer(false)} maxWidth="xs" fullWidth
                    aria-labelledby="unsaved-title">
                <DialogTitle id="unsaved-title">Discard what you have not saved?</DialogTitle>
                <DialogContent>
                    <p>Something you changed here has not been saved. If you go on, it is lost.</p>
                </DialogContent>
                <DialogActions>
                    <Button autoFocus onClick={() => this.answer(false)}>Cancel</Button>
                    <Button color="primary" onClick={() => this.answer(true)}>Discard</Button>
                </DialogActions>
            </Dialog>
        );
    }

    componentDidMount() {
        setAsker(() => new Promise((resolve) => {
            this.answers.push(resolve);
            this.setState({open: true});
        }));

        // Going to another page of the site: the router asks, through this dialog (see redux/store.js).
        this.unblock = this.props.history.block(() => (anyUnsaved() ? "unsaved" : undefined));

        // Closing the tab or loading it again: the browser asks, in its own words.
        this.beforeUnload = (e) => {
            if (!anyUnsaved()) return;
            e.preventDefault();
            e.returnValue = "";
        };
        window.addEventListener("beforeunload", this.beforeUnload);
    }

    componentWillUnmount() {
        setAsker(null);
        this.unblock();
        window.removeEventListener("beforeunload", this.beforeUnload);
        this.answer(false);
    }

    answer(discard) {
        const waiting = this.answers;
        this.answers = [];
        if (this.state.open) this.setState({open: false});
        waiting.forEach((resolve) => resolve(discard));
    }
}

export default withRouter(UnsavedGuard);
