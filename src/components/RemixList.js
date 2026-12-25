import React from "react";
import * as PropTypes from "prop-types";
import {connect} from "react-redux";
import {Link} from "react-router-dom";
import axios from "axios";
import classNames from "classnames";
import PlayIcon from "@material-ui/icons/PlayArrow";
import OpenIcon from "@material-ui/icons/ChevronRight";
import UpIcon from "@material-ui/icons/ArrowDropUp";
import DownIcon from "@material-ui/icons/ArrowDropDown";
import {getFormattedTrackTime, personName} from "../functions";
import {playTrack, loadPlaylist, setPageTracks} from "../redux/actions/track";
import {PlayState} from "../PlayState";
import Cover from "./Cover";
import CrateButton from "./CrateButton";
import LoadMore, {PAGE_SIZE} from "./LoadMore";
import {startFromTop} from "../engine";

// The columns that the list can be put in order by, and which way each goes when first chosen.
const COLUMNS = [
    {sort: "title", label: null, order: "asc", className: "col-title"},
    {sort: "by", label: "By", order: "asc", className: "col-by"},
    {sort: "remixes", label: "Remixes", order: "desc", className: "col-count"},
    {sort: "time", label: "Time", order: "desc", className: "col-time"},
    {sort: "published", label: "Released", order: "desc", className: "col-date"},
];

// What the list needs to know of a row, which is a remix or one of the site's tracks.
const keyOf = (track) => (track.remix ? track.remix.key : `track ${track.slug}`);
const countOf = (track) => (track.remix ? track.remix.remixes : track.remixes) || 0;
const dateOf = (track) => (track.remix ? (track.remix.published || track.remix.updated) : track.released);
const underOf = (track) => (track.remix
    ? `/api/remixes/${encodeURIComponent(track.remix.key)}/remixes`
    : `/api/tracks/${encodeURIComponent(track.slug)}/remixes`);

// A list of tracks or remixes as a tree: a row each, and under one that has been remixed, when it is opened,
// the remixes made from it, and so on down. A click on a column's heading puts the rows in order by it, at
// every level. The top of the tree is either fetched from an address, a part at a time, with more coming as
// the page is scrolled; or given as it is (the site's tracks, which stay in the site's order until a heading
// is clicked). The remixes under a row come when it is opened. With nothing in it, and nothing to say about
// that, the list is not shown at all.
class RemixList extends React.Component {

    static propTypes = {
        title: PropTypes.string.isRequired, // What the list is, as the heading of its first column.
        address: PropTypes.string, // Where the top of the list is fetched from (see get_public_remixes in main.py).
        items: PropTypes.array, // Or the top of the list itself: the site's tracks.
        showBy: PropTypes.bool, // With items: say who each is by all the same (they are not all the site's).
        empty: PropTypes.string, // What to say if there are none.
        noCount: PropTypes.bool, // Without the column that says how many remixes each has.
        onTotal: PropTypes.func, // Called with how many there are at the top level, once that is known.
        page: PropTypes.bool, // Its rows are the page's tracks: what the player starts when nothing has been chosen.
        ownOrder: PropTypes.bool, // The list has an order of its owner's, which it is in until a column is chosen.
        onReorder: PropTypes.func, // Its owner is looking: rows can be dragged into order; called with the rows as put.
        onRows: PropTypes.func, // Or: called with its rows as the player takes them, where a page has several lists.
        authToken: PropTypes.string, // Redux identity state - may be null
        trackContext: PropTypes.object, // Redux track state - may be null
        playState: PropTypes.string.isRequired, // Redux track state
        onLoadPlaylist: PropTypes.func.isRequired, // Redux track action
        onPlayTrack: PropTypes.func.isRequired, // Redux track action
        onSetPageTracks: PropTypes.func.isRequired, // Redux track action
    };

    state = {
        // The site's tracks are in the site's order until a column is chosen.
        sort: this.props.items || this.props.ownOrder ? null : "published",
        order: "desc",
        // The parts of the tree that have been fetched, by where each is fetched from:
        // {items, total, loading}. The top level is under the list's own address.
        lists: {},
        open: {}, // The keys of the remixes whose own remixes are shown.
    };

    render() {
        const top = this.topList();

        if (top && top.total === 0) {
            return this.props.empty ? <p className="empty">{this.props.empty}</p> : null;
        }
        // Nothing is drawn until it is known whether there is anything, so that an empty list does not
        // show for a moment. The end of the list still has to be there, to ask for the first part.
        // A list that has been asked for and not yet answered is still waiting: its total is not known.
        const waiting = !top || top.total == null;

        return (
            <div className={classNames("remix-list", {waiting, "no-by": !!this.props.items && !this.props.showBy, "no-count": !!this.props.noCount})}>
                <div className="remix-head noselect">
                    {COLUMNS.map((column) =>
                        <span key={column.sort} role="button" tabIndex={0}
                              className={classNames(column.className, {sorted: this.state.sort === column.sort})}
                              title={this.props.ownOrder && this.state.sort === column.sort && this.state.order !== column.order
                                  ? "Back to the order it was put in" : "Put in order by this"}
                              onClick={() => this.sortBy(column)}
                              onKeyDown={(e) => {
                                  if (e.key === "Enter") this.sortBy(column);
                              }}>
                            {column.label || this.props.title}
                            {/* Kept in its place when not shown, so that the headings do not move. */}
                            {this.state.order === "asc"
                                ? <UpIcon style={{visibility: this.state.sort === column.sort ? undefined : "hidden"}}/>
                                : <DownIcon style={{visibility: this.state.sort === column.sort ? undefined : "hidden"}}/>}
                        </span>
                    )}
                    <span className="col-star"/>
                </div>
                {top && this.renderRows(top, 0)}
                {this.props.address &&
                <LoadMore more={!top || top.items.length < top.total} onMore={() => this.getMore(this.props.address)}/>
                }
            </div>
        );
    }

    topList() {
        // The top of the tree: what has been fetched of it, or the rows that were given, in the order chosen.
        if (!this.props.items) return this.state.lists[this.props.address];

        const {sort, order} = this.state;
        const values = {
            title: (track) => track.title.toLowerCase(),
            by: () => "",
            remixes: countOf,
            time: (track) => track.time,
            published: dateOf,
        };
        const items = [...this.props.items];
        if (sort) {
            const value = values[sort];
            items.sort((a, b) => (value(a) < value(b) ? -1 : value(a) > value(b) ? 1 : 0) * (order === "asc" ? 1 : -1));
        }
        return {items, total: items.length};
    }

    renderRows(list, depth) {
        if (!list) return null;

        const rows = [];
        list.items.forEach((track) => {
            const key = keyOf(track);
            const remixes = countOf(track);
            const open = !!this.state.open[key];
            const under = underOf(track);

            rows.push(
                <div key={key} className={classNames("remix-row", {current: this.isCurrentTrack(track), movable: depth === 0 && this.arranging()})}
                     {...(depth === 0 && this.arranging() ? this.dragProps(track) : {})}>
                    <div className="col-title" style={{paddingLeft: `${depth * 30}px`}}>
                        {/* The arrow that opens it, or the space of one. */}
                        <div className={classNames("row-open", {open, none: !remixes})} role={remixes ? "button" : undefined}
                             tabIndex={remixes ? 0 : undefined}
                             title={remixes ? (open ? "Close the remixes made from this" : "Show the remixes made from this") : undefined}
                             onClick={() => remixes && this.toggle(track)}
                             onKeyDown={(e) => {
                                 if (e.key === "Enter" && remixes) this.toggle(track);
                             }}>
                            <OpenIcon/>
                        </div>
                        <div className="row-play" role="button" tabIndex={0} title={`Play ${track.title}`}
                             onClick={() => this.playTrack(track)}
                             onKeyDown={(e) => {
                                 if (e.key === "Enter") this.playTrack(track);
                             }}>
                            <Cover cover={track.cover} name={track.title} size={44}/>
                            <PlayIcon/>
                        </div>
                        <div className="row-what">
                            {/* What only the listener can see says so after its name, as a live set does. */}
                            <div className="row-line">
                                <Link className="row-title" to={`/${track.slug}`}>{track.title}</Link>
                                {track.remix && track.remix.mine && !track.remix.public && <span className="row-badge">Private</span>}
                            </div>
                            {/* A user's own track was made from nothing, and has no such line. */}
                            {track.remix && track.remix.source &&
                            <div className="row-credit">
                                remix of <Link to={track.remix.source.path}>{track.remix.source.title}</Link>
                            </div>
                            }
                        </div>
                    </div>
                    <div className="col-by">
                        {track.remix && track.remix.by && <Link to={track.remix.by.path} title={`@${track.remix.by.handle}`}>{personName(track.remix.by)}</Link>}
                    </div>
                    <div className="col-count">{remixes || ""}</div>
                    <div className="col-time">{getFormattedTrackTime(track.time)}</div>
                    <div className="col-date">
                        {dateOf(track) != null && new Date(dateOf(track) * 1000).toLocaleDateString(undefined, {day: "numeric", month: "short", year: "numeric"})}
                    </div>
                    <div className="col-star"><CrateButton track={track} size={22}/></div>
                </div>
            );

            if (open) {
                const inner = this.state.lists[under];
                rows.push(<React.Fragment key={`${key} under`}>{this.renderRows(inner, depth + 1)}</React.Fragment>);
                if (inner && inner.items.length < inner.total) {
                    rows.push(
                        <div key={`${key} more`} className="remix-row more" style={{paddingLeft: `${(depth + 1) * 30 + 44}px`}}>
                            <span role="button" tabIndex={0} onClick={() => this.getMore(under)}
                                  onKeyDown={(e) => {
                                      if (e.key === "Enter") this.getMore(under);
                                  }}>
                                Show {Math.min(PAGE_SIZE, inner.total - inner.items.length)} more of {inner.total}
                            </span>
                        </div>
                    );
                }
            }
        });
        return rows;
    }

    componentDidMount() {
        // A list that is given its rows has them from the start.
        this.updatePageTracks();
    }

    componentDidUpdate(prevProps) {
        // A different list, or a different login: start again.
        if (this.props.address !== prevProps.address || this.props.authToken !== prevProps.authToken) {
            this.fetches = (this.fetches || 0) + 1;
            this.setState({lists: {}, open: {}});
        }
        this.updatePageTracks();
    }

    componentWillUnmount() {
        this.gone = true;
        if (this.props.page) this.props.onSetPageTracks([]);
        if (this.props.onRows) this.props.onRows([]);
    }

    contextOf(track) {
        // A row as the player takes it. A remix's own changes are fetched when it is played.
        return {
            trackSlug: track.slug, title: track.title, piece: track.piece, time: track.time,
            ...(track.remix ? {remixKey: track.remix.key} : {settings: track.settings})
        };
    }

    playlistRows() {
        // The rows shown, in the order shown. A track can be in the tree twice; it is in the list once.
        const seen = new Set();
        return this.shownRows(this.topList()).filter((other) => !seen.has(other.slug) && seen.add(other.slug));
    }

    updatePageTracks() {
        // Tell the player what is on the page, when the rows shown have changed.
        if (!this.props.page && !this.props.onRows) return;
        const rows = this.playlistRows();
        const shown = rows.map((row) => row.slug).join("\n");
        if (shown === this.pageShown) return;
        this.pageShown = shown;
        const tracks = rows.map((row) => this.contextOf(row));
        if (this.props.onRows) this.props.onRows(tracks);
        else this.props.onSetPageTracks(tracks);
    }

    getMore(address, fresh) {
        // The next part of one of the tree's lists, after what has been fetched of it. Or, fresh, its first
        // part again in a new order: the rows that are there stay until the new ones have come, so that the
        // list does not empty and fill again.
        const list = this.state.lists[address] || {items: [], total: null, loading: false};
        if (!fresh && (list.loading || (list.total != null && list.items.length >= list.total))) return;
        const before = fresh ? [] : list.items;

        const fetches = this.fetches || 0;
        // With no column chosen: its owner's order, where the list has one.
        const sort = this.state.sort || (this.props.ownOrder && address === this.props.address ? "own" : "published");
        const order = this.state.sort ? this.state.order : undefined;
        const headers = this.props.authToken ? {'Authorization': `Bearer ${this.props.authToken}`} : {};
        this.setState((state) => ({lists: {...state.lists, [address]: {...list, loading: true}}}));

        axios.get(address, {headers, params: {offset: before.length, limit: PAGE_SIZE, sort, order}}).then((response) => {
            if (this.gone || fetches !== (this.fetches || 0)) return;
            // One that was made public in the meantime may come twice.
            const have = new Set(before.map(keyOf));
            const items = [...before, ...response.data.items.filter((track) => !have.has(keyOf(track)))];
            const total = response.data.items.length === 0 ? items.length : response.data.total;
            this.setState((state) => ({lists: {...state.lists, [address]: {items, total, loading: false}}}));
            if (address === this.props.address && this.props.onTotal) this.props.onTotal(response.data.total);
        }).catch(() => {
            if (this.gone || fetches !== (this.fetches || 0)) return;
            // Nothing more is asked for after a failure.
            this.setState((state) => ({lists: {...state.lists, [address]: {items: list.items, total: list.items.length, loading: false}}}));
        });
    }

    arranging() {
        // Whether rows can be dragged into order: by the list's owner, while it is in the order it was put in.
        return !!this.props.onReorder && !this.state.sort;
    }

    dragProps(track) {
        const key = keyOf(track);
        return {
            draggable: true,
            title: "Drag to put in order",
            onDragStart: (e) => {
                this.dragged = key;
                e.dataTransfer.effectAllowed = "move";
                e.dataTransfer.setData("text/plain", track.title); // Some browsers will not drag without it.
            },
            onDragOver: (e) => { if (this.dragged != null) e.preventDefault(); },
            onDrop: (e) => {
                e.preventDefault();
                if (this.dragged != null) this.moveRow(this.dragged, key);
                this.dragged = null;
            },
            onDragEnd: () => { this.dragged = null; },
        };
    }

    moveRow(fromKey, toKey) {
        // Put one row where another is, among the top rows.
        const top = this.topList();
        if (!top || fromKey === toKey) return;
        const items = top.items.slice();
        const from = items.findIndex((track) => keyOf(track) === fromKey);
        const to = items.findIndex((track) => keyOf(track) === toKey);
        if (from < 0 || to < 0) return;
        items.splice(to, 0, items.splice(from, 1)[0]);
        if (!this.props.items) {
            const {address} = this.props;
            this.setState((state) => ({lists: {...state.lists, [address]: {...state.lists[address], items}}}));
        }
        this.props.onReorder(items);
    }

    toggle(track) {
        const key = keyOf(track);
        const open = !this.state.open[key];
        this.setState((state) => ({open: {...state.open, [key]: open}}));
        if (open && !this.state.lists[underOf(track)]) this.getMore(underOf(track));
    }

    sortBy(column) {
        // The same column again turns the order round. What was open is closed: its rows have moved.
        const again = this.state.sort === column.sort;
        const order = again ? (this.state.order === "asc" ? "desc" : "asc") : column.order;
        this.fetches = (this.fetches || 0) + 1;
        // A list with an order of its owner's goes back to that on the third press: one way, the other, as put.
        const back = again && this.state.order !== column.order && (this.props.ownOrder || (this.props.items && this.props.onReorder));
        // What is under the rows goes; the top rows stay as they are until they come in the new order.
        const {address} = this.props;
        const top = address && this.state.lists[address];
        this.setState({sort: back ? null : column.sort, order, lists: top ? {[address]: top} : {}, open: {}},
            () => { if (top) this.getMore(address, true); });
    }

    isCurrentTrack(track) {
        const {trackContext, playState} = this.props;
        return trackContext != null
            && playState !== PlayState.Error
            && trackContext.trackSlug === track.slug;
    }

    shownRows(list, rows = []) {
        // Every row that is shown, from the top down, with the remixes under those that are open.
        if (!list) return rows;
        list.items.forEach((track) => {
            rows.push(track);
            if (this.state.open[keyOf(track)]) this.shownRows(this.state.lists[underOf(track)], rows);
        });
        return rows;
    }

    async playTrack(track) {
        // The list does not carry what each remix changes about its piece, which is most of what it is:
        // that is fetched when it is played (here for the one pressed, by the player for the others).
        const contextOf = (other) => this.contextOf(other);

        // The other rows shown are played after it, in the order shown, and are what the player's next and
        // previous buttons move between. A track can be in the tree twice; it is in the list once.
        const rows = this.playlistRows();
        const playlist = rows.map((other) => ({...contextOf(other), isPlaying: false}));

        let trackContext = contextOf(track);
        if (track.remix) {
            const headers = this.props.authToken ? {'Authorization': `Bearer ${this.props.authToken}`} : {};
            try {
                const response = await axios.get(`/api/remixes/${encodeURIComponent(track.remix.key)}`, {headers});
                trackContext = {...trackContext, settings: response.data.settings};
            } catch (error) {
                console.error('Unable to play the remix:', error);
                return;
            }
        }

        // A play button starts a track from its beginning, also one that was stopped part of the way through.
        startFromTop(trackContext.piece);
        this.props.onLoadPlaylist(playlist);
        this.props.onPlayTrack(trackContext);
    }
}

const mapReduxStateToProps = (state) => ({
    authToken: state.identity.authToken,
    trackContext: state.track.trackContext,
    playState: state.track.playState,
});

const mapReduxDispatchToProps = (dispatch) => ({
    onLoadPlaylist: (playlist) => dispatch(loadPlaylist(playlist)),
    onPlayTrack: (trackContext) => dispatch(playTrack(trackContext)),
    onSetPageTracks: (tracks) => dispatch(setPageTracks(tracks)),
});

export default connect(
    mapReduxStateToProps,
    mapReduxDispatchToProps
)(RemixList);
