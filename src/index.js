import React from "react";
import ReactDOM from "react-dom";
import {Provider as ReduxProvider} from "react-redux";
import {ConnectedRouter} from "connected-react-router";
import {createTheme, MuiThemeProvider} from "@material-ui/core";
import CssBaseline from "@material-ui/core/CssBaseline";
import {SnackbarProvider} from "notistack";
import {history, store} from "./redux/store";
import App from "./components/App";

// NOTE: The 'assert' and 'process' npm packages have been installed as workarounds.

// The dialogs (Material UI) take their colours and font from the theme's variables: see static/theme/theme.css.
// They are taken again when the page's theme is changed (see siteTheme.js).
const themeStyle = getComputedStyle(document.documentElement);
const themeValue = (name) => themeStyle.getPropertyValue(name).trim();

const dialogTheme = () => createTheme({
    typography: {
        useNextVariants: true,
        fontFamily: themeValue("--font"),
        color: "silver"
    },
    palette: {
        type: themeStyle.colorScheme === "light" ? "light" : "dark",
        background: {
            paper: themeValue("--dialog"),
            default: themeValue("--page")
        },
        primary: {
            main: themeValue("--button"),
            dark: themeValue("--button-hover"),
            contrastText: themeValue("--button-text")
        },
        secondary: {
            main: themeValue("--favourite")
        },
        text: {
            primary: themeValue("--text"),
            secondary: themeValue("--text-strong"),
            disabled: "rgba(102, 102, 102, 1)",
            hint: themeValue("--text-strong")
        }
    },
    shape: {
        borderRadius: 8
    },
    props: {
        // A dialog or a menu does not stop the page behind it scrolling. Stopping it takes the page's
        // scrollbar away while the dialog is open, and everything on the page moves sideways.
        MuiModal: {
            disableScrollLock: true
        }
    },
    overrides: {
        MuiPaper: {
            root: {
                border: "2px solid var(--line)"
            },
            rounded: {
                borderRadius: "var(--radius-panel)"
            }
        },
        // A button's words are capitals, which sit high in the space a line of text is given: that space
        // allows for letters that hang below the line. The label is cut down to the height of the capitals,
        // so that they are centred in the button whatever the font. The button keeps its height by itself.
        MuiButton: {
            root: {
                minHeight: "36px",
                borderRadius: "var(--radius-panel)"
            },
            label: {
                display: "block", // The cut applies to a block of text, not to a row of things.
                textBoxTrim: "trim-both",
                textBoxEdge: "cap alphabetic"
            }
        }
    }
});

class Themed extends React.Component {

    state = {theme: dialogTheme()};

    again = () => this.setState({theme: dialogTheme()});

    componentDidMount() {
        window.addEventListener("playnode-theme", this.again);
    }

    render() {
        return <MuiThemeProvider theme={this.state.theme}>{this.props.children}</MuiThemeProvider>;
    }
}

// A site that makes no new accounts offers no login to a visitor: the page is marked while nobody is logged
// in, and what needs an account is then not shown (see .needs-login in style/bundle.less).
const markLogin = () => document.documentElement.classList.toggle(
    "no-login", !window.SITE.signup && !store.getState().identity.authToken);
markLogin();
store.subscribe(markLogin);

ReactDOM.render(
    <ReduxProvider store={store}>
        <Themed>
            <CssBaseline/>
            <ConnectedRouter history={history}>
                <SnackbarProvider maxSnack={3}>
                    <App/>
                </SnackbarProvider>
            </ConnectedRouter>
        </Themed>
    </ReduxProvider>,
    document.getElementById('root'));