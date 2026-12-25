import React, {Suspense} from "react";
import * as PropTypes from "prop-types";
import {Link, Route, Switch, Redirect, withRouter} from "react-router-dom";
import {connect} from "react-redux";
import classNames from "classnames";
import AudioVisualizer from "./AudioVisualizer";
import Login from "./Login";
import LoginCode from "./LoginCode";
import OpenLogin from "./OpenLogin";
import VerifyLogin from "./VerifyLogin";
import PagePlayer from "./PagePlayer";
import RequireAuth from "./RequireAuth";
import RequireAnon from "./RequireAnon";
import Spinner from "./Spinner";
import UnsavedGuard from "./UnsavedGuard";
import ErrorBoundary from "./ErrorBoundary";
import HistoryArrows from "./HistoryArrows";

// https://reactjs.org/docs/code-splitting.html
const Home = React.lazy(() => import("./Home"));
const ViewTrack = React.lazy(() => import("./ViewTrack"));
const NotFound = React.lazy(() => import("./NotFound"));
const TrackInfo = React.lazy(() => import("./TrackInfo"));
const Follows = React.lazy(() => import("./Follows"));
const Moderation = React.lazy(() => import("./Moderation"));
const Account = React.lazy(() => import("./Account"));
const MixInfo = React.lazy(() => import("./MixInfo"));
const Admin = React.lazy(() => import("./Admin"));
const AdminHtml = React.lazy(() => import("./AdminHtml"));
const AdminThemes = React.lazy(() => import("./AdminThemes"));
const ThemeBuilder = React.lazy(() => import("./ThemeBuilder"));
const Room = React.lazy(() => import("./Room"));

class App extends React.Component {

    static propTypes = {
        location: PropTypes.object.isRequired, // withRouter
        contentsHidden: PropTypes.bool.isRequired, // Redux visuals state
    };

    componentDidMount() {
        // How far the window has scrolled, for the fade where the page goes under the player bar (bundle.less),
        // and how long that fade is: it shortens to nothing as the end of the page is reached, where there is
        // no more to come from under the bar.
        const FADE = 56;
        this.measure = () => {
            const root = document.documentElement;
            const left = root.scrollHeight - window.innerHeight - window.scrollY;
            root.style.setProperty("--scroll-y", `${Math.round(window.scrollY)}px`);
            // Where the page's content starts in the document, which is where its mask is measured from.
            let top = 0;
            for (let el = document.querySelector(".main-view .page"); el; el = el.offsetParent) top += el.offsetTop;
            root.style.setProperty("--page-top", `${Math.round(top)}px`);
            root.style.setProperty("--page-fade", `${Math.round(Math.max(0, Math.min(FADE, left)))}px`);
        };
        this.scrolled = () => {
            if (this.frame) return;
            this.frame = requestAnimationFrame(() => {
                this.frame = null;
                this.measure();
            });
        };
        window.addEventListener("scroll", this.scrolled, {passive: true});
        window.addEventListener("resize", this.scrolled);
        // The page grows as its lists arrive, and changes with the address.
        // Measured at once, before the change is drawn: a frame later, a page that has just arrived would be
        // drawn once without its top taken off its least height, taller than the window, and the window's
        // scrollbar would show for that frame.
        this.grown = new ResizeObserver(this.measure);
        this.grown.observe(document.body);
        this.scrolled();
    }

    componentDidUpdate(prevProps) {
        // With the page put away to show the visuals, the window's scrollbar goes too. The place scrolled to
        // is kept.
        if (prevProps.contentsHidden !== this.props.contentsHidden) {
            document.documentElement.classList.toggle("bare", this.props.contentsHidden);
        }
    }

    componentWillUnmount() {
        window.removeEventListener("scroll", this.scrolled);
        window.removeEventListener("resize", this.scrolled);
        this.grown.disconnect();
    }

    render() {
        return (
            <React.Fragment>
                <ErrorBoundary>
                    <AudioVisualizer/>
                </ErrorBoundary>
                {/* The header: a band of frosted glass that the page slides under, with the logo on it.
                    A page may put a title and buttons on it too (see ViewTrack). */}
                <div className={classNames("site-header", {bare: this.props.contentsHidden})}>
                    <div className="site-header-glass"/>
                    <div className="site-brand">
                        {/* The theme may show a picture in place of the name. */}
                        <Link to="/" className="site-logo" title={window.SITE.name}>
                            {window.SITE.name}
                        </Link>
                        <HistoryArrows/>
                    </div>
                </div>
                <div className="main-view" style={{visibility: this.props.contentsHidden ? "hidden" : "visible"}}>
                    <Switch>
                        <Route exact path="/" render={() =>
                            <Suspense fallback={<Spinner/>}>
                                <Home/>
                            </Suspense>
                        }/>
                        {/* Where a login link from an email leads. */}
                        <Route exact path="/login/verify" component={VerifyLogin}/>
                        <Route exact path="/login" render={() => (
                            <React.Fragment>
                                <RequireAnon>
                                    <OpenLogin/>
                                </RequireAnon>
                                <RequireAuth>
                                    <Redirect to="/"/>
                                </RequireAuth>
                            </React.Fragment>
                        )}/>
                        {/* The mixer used to be a page. It is now a panel opened from the player. */}
                        <Redirect from="/mix" to="/"/>
                        {/* This used to be a page. It is now opened from the player. */}
                        <Redirect from="/settings" to="/"/>
                        {/* The logged-in user's account: what their profile says, and logging out. */}
                        <Route exact path="/account" render={() =>
                            <Suspense fallback={<Spinner/>}>
                                <Account/>
                            </Suspense>
                        }/>
                        {/* Where moderators look at the images that users have sent. */}
                        <Route exact path="/moderation" render={() =>
                            <Suspense fallback={<Spinner/>}>
                                <Moderation/>
                            </Suspense>
                        }/>
                        {/* A recorded mix. */}
                        <Route exact path="/mixes/:key" render={(props) =>
                            <Suspense fallback={<Spinner/>}>
                                <MixInfo mixKey={props.match.params.key}/>
                            </Suspense>
                        }/>
                        {/* A listening room. */}
                        <Route exact path="/rooms/:key" render={(props) =>
                            <Suspense fallback={<Spinner/>}>
                                <Room roomKey={props.match.params.key}/>
                            </Suspense>
                        }/>
                        {/* Where the site's admin changes what the site says of itself. */}
                        <Route exact path="/admin" render={() =>
                            <Suspense fallback={<Spinner/>}>
                                <Admin/>
                            </Suspense>
                        }/>
                        <Route exact path="/admin/:which(head|body)" render={(props) =>
                            <Suspense fallback={<Spinner/>}>
                                <AdminHtml which={props.match.params.which}/>
                            </Suspense>
                        }/>
                        {/* The site's themes, and the builder that one is made and changed in. */}
                        <Route exact path="/admin/themes" render={() =>
                            <Suspense fallback={<Spinner/>}>
                                <AdminThemes/>
                            </Suspense>
                        }/>
                        <Route exact path="/admin/themes/:key" render={(props) =>
                            <Suspense fallback={<Spinner/>}>
                                <ThemeBuilder key={props.match.params.key} themeKey={props.match.params.key}/>
                            </Suspense>
                        }/>
                        {/* Where profiles used to be. */}
                        <Route exact path="/u/:handle" render={(props) =>
                            <Redirect to={`/${props.match.params.handle}`}/>
                        }/>
                        {/* A track or a remix is reached at the page about it; the page where it is played and
                            changed is under that. A remix cannot be named after one of these pages.
                            /remix/:key is a remix whose user has no handle, and where remixes used to be. */}
                        <Route exact path="/remix/:key/project" render={(props) =>
                            <Suspense fallback={<Spinner/>}>
                                <ViewTrack trackSlug={`remix/${props.match.params.key}`}/>
                            </Suspense>
                        }/>
                        <Route exact path="/remix/:key" render={(props) =>
                            <Suspense fallback={<Spinner/>}>
                                <TrackInfo trackSlug={`remix/${props.match.params.key}`}/>
                            </Suspense>
                        }/>
                        <Route exact path="/:handle/:remix/project" render={(props) =>
                            <Suspense fallback={<Spinner/>}>
                                <ViewTrack trackSlug={`${props.match.params.handle}/${props.match.params.remix}`}/>
                            </Suspense>
                        }/>
                        <Route exact path="/:track/project" render={(props) =>
                            <Suspense fallback={<Spinner/>}>
                                <ViewTrack trackSlug={props.match.params.track}/>
                            </Suspense>
                        }/>
                        {/* Where the pages about tracks used to be. */}
                        <Route exact path="/:handle/:remix/about" render={(props) =>
                            <Redirect to={`/${props.match.params.handle}/${props.match.params.remix}`}/>
                        }/>
                        <Route exact path="/:track/about" render={(props) =>
                            <Redirect to={`/${props.match.params.track}`}/>
                        }/>
                        <Route exact path="/:handle/:which(followers|following)" render={(props) =>
                            <Suspense fallback={<Spinner/>}>
                                <Follows handle={props.match.params.handle} which={props.match.params.which}/>
                            </Suspense>
                        }/>
                        {/* A track of the site or, if there is none of that name, a user's profile. The tabs of a
                            profile are one route, so that going between them is not a new page: nothing is
                            fetched again and the page does not come in afresh. */}
                        <Route exact path={["/:track/:tab(favourites)", "/:track"]} render={(props) =>
                            <Suspense fallback={<Spinner/>}>
                                <TrackInfo trackSlug={props.match.params.track} tab={props.match.params.tab}/>
                            </Suspense>
                        }/>
                        <Route exact path="/:handle/:remix" render={(props) =>
                            <Suspense fallback={<Spinner/>}>
                                <TrackInfo trackSlug={`${props.match.params.handle}/${props.match.params.remix}`}/>
                            </Suspense>
                        }/>
                        <Route render={() => (
                            <Suspense fallback={<Spinner/>}>
                                <NotFound/>
                            </Suspense>
                        )}/>
                    </Switch>
                </div>
                <PagePlayer/>
                <Login/>
                <LoginCode/>
                <UnsavedGuard/>
                {/* Checks any remembered login and gets the user info. */}
                <RequireAuth/>
            </React.Fragment>
        )
    }
}

const mapReduxStateToProps = (state) => ({
    contentsHidden: state.visuals.contentsHidden,
});

const mapReduxDispatchToProps = (dispatch) => ({});

export default withRouter(connect(
    mapReduxStateToProps,
    mapReduxDispatchToProps
)(App));