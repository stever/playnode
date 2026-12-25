import React from "react";
import * as PropTypes from "prop-types";
import {connect} from "react-redux";
import axios from "axios";
import {withSnackbar} from "notistack";
import Avatar from "@material-ui/core/Avatar";
import Button from "@material-ui/core/Button";
import FormControl from "@material-ui/core/FormControl";
import FormControlLabel from "@material-ui/core/FormControlLabel";
import Checkbox from "@material-ui/core/Checkbox";
import Dialog from "@material-ui/core/Dialog";
import Input from "@material-ui/core/Input";
import InputLabel from "@material-ui/core/InputLabel";
import LockOutlinedIcon from "@material-ui/icons/LockOutlined";
import Typography from "@material-ui/core/Typography";
import withStyles from "@material-ui/core/styles/withStyles";
import {attemptLogin, closeLogin} from "../redux/actions/identity";

// Logging in. An email address is sent a link, which logs in whoever follows it (see VerifyLogin), and makes
// their account the first time where the site takes new users. A user who has a password may give it instead.
class Login extends React.Component {

    static propTypes = {
        classes: PropTypes.object.isRequired, // withStyles
        enqueueSnackbar: PropTypes.func.isRequired, // withSnackbar
        onAttemptLogin: PropTypes.func.isRequired, // Redux identity action
        onCloseLogin: PropTypes.func.isRequired, // Redux identity action
        authError: PropTypes.object, // Redux identity state - may be null
        loginOpen: PropTypes.bool.isRequired, // Redux identity state
    };

    state = {
        email: "",
        password: "",
        remember: true,
        withPassword: false, // Whether a password is asked for, in place of sending a link.
        sending: false,
        sentTo: null, // The address a link was sent to, once one has been.
    };

    render() {
        const {classes} = this.props;
        const {email, password, remember, withPassword, sending, sentTo} = this.state;

        return (
            <Dialog open={this.props.loginOpen}
                    onClose={() => this.props.onCloseLogin()}
                    maxWidth="xs"
                    fullWidth
                    aria-labelledby="login-title">
                <div className={classes.content}>
                    <Avatar className={classes.avatar}>
                        <LockOutlinedIcon/>
                    </Avatar>
                    <Typography id="login-title" component="h1" variant="h5">
                        {sentTo ? "Check your email" : `Log in to ${window.SITE.name}`}
                    </Typography>
                    {sentTo ?
                        <div className={classes.form}>
                            <Typography className={classes.words}>
                                If <b>{sentTo}</b> can log in here, a link is on its way to it. The link works
                                once, and for 15 minutes. Open it in this browser.
                            </Typography>
                            <Button fullWidth className={classes.other}
                                    onClick={() => this.setState({sentTo: null})}>
                                Use another address
                            </Button>
                        </div>
                        :
                        <form className={classes.form} method="post" onSubmit={(e) => this.handleSubmit(e)}>
                            <FormControl margin="normal" required fullWidth>
                                <InputLabel htmlFor="email">Email address</InputLabel>
                                <Input id="email" name="email" type="email" autoComplete="email" autoFocus
                                       value={email} onChange={(e) => this.setState({email: e.target.value})}/>
                            </FormControl>
                            {withPassword &&
                            <React.Fragment>
                                <FormControl margin="normal" required fullWidth>
                                    <InputLabel htmlFor="password">Password</InputLabel>
                                    <Input name="password" type="password" id="password" autoComplete="current-password"
                                           value={password} onChange={(e) => this.setState({password: e.target.value})}/>
                                </FormControl>
                                <FormControlLabel
                                    control={<Checkbox id="remember" color="primary" checked={remember}
                                                       onChange={(e) => this.setState({remember: e.target.checked})}/>}
                                    label="Remember me"
                                />
                            </React.Fragment>}
                            {!withPassword &&
                            <Typography className={classes.words} variant="body2">
                                We will email you a link that logs you in. There is no password to remember.
                                {window.SITE.signup ? " If you are new here, the link also makes your account." : " New accounts are not being made here at present."}
                            </Typography>}
                            <Button
                                type="submit"
                                fullWidth
                                variant="contained"
                                color="primary"
                                disabled={sending}
                                className={classes.submit}
                            >
                                {withPassword ? "Log in" : "Email me a link"}
                            </Button>
                            <Button fullWidth className={classes.other}
                                    onClick={() => this.setState({withPassword: !withPassword})}>
                                {withPassword ? "Email me a link instead" : "Use a password instead"}
                            </Button>
                        </form>}
                </div>
            </Dialog>
        );
    }

    handleSubmit(e) {
        e.preventDefault();
        const email = this.state.email.trim();
        if (!email) return;
        if (this.state.withPassword) {
            this.props.onAttemptLogin(email, this.state.password, this.state.remember);
            return;
        }

        this.setState({sending: true});
        axios.post('/login/email', {email}).then(() => {
            this.setState({sending: false, sentTo: email});
        }).catch((error) => {
            this.setState({sending: false});
            const status = error.response && error.response.status;
            this.props.enqueueSnackbar(
                status === 429 ? 'Too many links have been asked for. Try again in a quarter of an hour.'
                    : status === 400 ? 'That does not look like an email address.'
                        : 'The link could not be sent. Try again in a moment.',
                {variant: 'warning'});
        });
    }

    componentDidUpdate(prevProps, prevState, snapshot) {
        if (this.props.authError && this.props.authError !== prevProps.authError) {
            this.setState({password: ""});
            const password = document.getElementById('password');
            if (password) password.focus();
            this.props.enqueueSnackbar('Login failed. Email address ' +
                'and/or password invalid.', {variant: 'warning'});
        }
        if (prevProps.loginOpen && !this.props.loginOpen) {
            // Closed: the next time it opens it starts again, with the address kept.
            this.setState({password: "", sentTo: null, sending: false});
        }
    }
}

const styles = theme => ({
    content: {
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        padding: `${theme.spacing(2)}px ${theme.spacing(3)}px ${theme.spacing(3)}px`,
    },
    avatar: {
        margin: theme.spacing(1),
        backgroundColor: theme.palette.secondary.main,
    },
    form: {
        width: '100%', // Fix IE 11 issue.
        marginTop: theme.spacing(1),
    },
    submit: {
        marginTop: theme.spacing(3),
    },
    words: {
        marginTop: theme.spacing(2),
    },
    other: {
        marginTop: theme.spacing(1),
        textTransform: 'none',
    },
});

const mapReduxStateToProps = (state) => ({
    authError: state.identity.authError,
    loginOpen: state.identity.loginOpen
});

const mapReduxDispatchToProps = (dispatch) => ({
    onAttemptLogin: (username, password, remember) => dispatch(attemptLogin(username, password, remember)),
    onCloseLogin: () => dispatch(closeLogin()),
});

export default connect(
    mapReduxStateToProps,
    mapReduxDispatchToProps
)(withStyles(styles)(withSnackbar(Login)));