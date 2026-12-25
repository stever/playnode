import React from "react";
import * as PropTypes from "prop-types";
import {Link, withRouter} from "react-router-dom";
import Button from "@material-ui/core/Button";
import Dialog from "@material-ui/core/Dialog";
import DialogTitle from "@material-ui/core/DialogTitle";
import DialogContent from "@material-ui/core/DialogContent";
import DialogActions from "@material-ui/core/DialogActions";
import {personName} from "../functions";
import {publicRooms, myRooms, starredRooms, makeRoom} from "../rooms";
import starred from "../starred";
import StarButton from "./StarButton";
import SortHead, {sortedRows, dragProps} from "./SortHead";
import axios from "axios";

// What a room is put in order by, for each column.
const VALUES = {
    title: (room) => room.name.toLowerCase(),
    by: (room) => (room.by ? (room.by.name || room.by.handle).toLowerCase() : ""),
    time: (room) => (room.live ? room.listeners + 1 : 0),
};
import {watch, leave} from "../unsaved";

const REFRESH_MS = 10000;

// The listening rooms: those that are public, the logged-in user's own, and those they have starred (which is
// how a private room of someone else's is kept in reach). A room that is live says so and
// how many are listening. A logged-in user can make a room. Not shown where the server has no rooms.
class RoomList extends React.Component {

    static propTypes = {
        authToken: PropTypes.string, // May be null
        items: PropTypes.array, // The rooms to list (someone's favourites), in place of fetching any; no making of a room.
        orderAddress: PropTypes.string, // Its owner is looking: rows can be dragged into order, which is kept there.
        onReorder: PropTypes.func, // Called with the rows as they have been put.
        history: PropTypes.object.isRequired, // withRouter
    };

    state = {
        rooms: null,
        sort: null, // The column it is in order by, or null for the order it came in.
        order: null,
        newOpen: false,
        name: "",
        about: "",
        isPublic: true,
        failed: null,
    };

    render() {
        const came = this.props.items || this.state.rooms;
        if (!came) return null;
        if (came.length === 0 && (!this.props.authToken || this.props.items)) return null;
        const {sort, order} = this.state;
        const rooms = sortedRows(came, sort, order, VALUES);
        const arranging = !!this.props.orderAddress && !!this.props.items && !sort;
        const columns = [
            {sort: "title", label: this.props.items ? "Favourite rooms" : "Rooms", className: "col-title", order: "asc"},
            {sort: "by", label: "By", className: "col-by", order: "asc"},
            {sort: "time", label: "Listening", className: "col-time", order: "desc"},
        ];

        return (
            <div className="remix-list mix-rows">
                <SortHead columns={columns} sort={sort} order={order} onSort={(next) => this.setState(next)}/>
                {rooms.map((room) => (
                    <div key={room.key} className={"remix-row" + (arranging ? " movable" : "")}
                         {...(arranging ? dragProps(this, came, room.key, room.name, (rows) => this.reorder(rows)) : {})}>
                        <div className="col-title">
                            <div className="row-what">
                                <div className="row-line">
                                    <Link className="row-title" to={`/rooms/${room.key}`}>{room.name}</Link>
                                    {room.live && <span className="row-badge live">Live</span>}
                                    {!room.public && <span className="row-badge">Private</span>}
                                </div>
                                {/* What it says about itself, on one line. A row with nothing to say is as tall,
                                    with its name in the middle. */}
                                {room.about && <div className="row-credit" title={room.about}>{room.about}</div>}
                            </div>
                        </div>
                        <div className="col-by">
                            {room.by && <Link to={`/${room.by.handle}`} title={`@${room.by.handle}`}>{personName(room.by)}</Link>}
                        </div>
                        <div className="col-time">{room.live ? room.listeners : ""}</div>
                        <div className="col-star"><StarButton kind="rooms" id={room.key} size={22}/></div>
                    </div>
                ))}
                {this.props.authToken && !this.props.items &&
                <div className="remix-row more">
                    <a role="button" tabIndex={0} onClick={() => this.setState({newOpen: true, failed: null})}
                       onKeyDown={(e) => { if (e.key === "Enter") this.setState({newOpen: true, failed: null}); }}>
                        Make a room
                    </a>
                </div>
                }

                <Dialog open={this.state.newOpen} onClose={() => this.closeNew()}
                        maxWidth="xs" fullWidth aria-labelledby="room-new-title">
                    <DialogTitle id="room-new-title">Make a room</DialogTitle>
                    <DialogContent className="track-info">
                        <div className="remix-title">
                            <label>
                                Name
                                <input type="text" maxLength={100} autoFocus value={this.state.name}
                                       onChange={(e) => this.setState({name: e.target.value})}
                                       onKeyDown={(e) => { if (e.key === "Enter") this.make(); }}/>
                            </label>
                        </div>
                        <div className="remix-title tall">
                            <label>
                                About
                                <textarea rows={3} maxLength={400} placeholder="What it is for, if you like"
                                          value={this.state.about} onChange={(e) => this.setState({about: e.target.value})}/>
                            </label>
                        </div>
                        <div className="remix-title">
                            <label className="tick">
                                <input type="checkbox" checked={this.state.isPublic}
                                       onChange={(e) => this.setState({isPublic: e.target.checked})}/>
                                Public
                            </label>
                        </div>
                        <p className="dim">
                            {this.state.isPublic
                                ? "It is listed here for everyone."
                                : "It is not listed. Whoever you give its address to can come in."}
                        </p>
                        {this.state.failed && <p className="failed">{this.state.failed}</p>}
                    </DialogContent>
                    <DialogActions>
                        <Button onClick={() => this.closeNew()}>Cancel</Button>
                        <Button color="primary" disabled={!this.state.name.trim()} onClick={() => this.make()}>Make it</Button>
                    </DialogActions>
                </Dialog>
            </div>
        );
    }

    componentDidMount() {
        this.fetch();
        this.timer = setInterval(() => this.fetch(), REFRESH_MS);
        this.unwatch = watch(() => this.unsaved());
        this.offStarred = starred.on(() => this.fetch());
    }

    unsaved() {
        // Whether a room is being written in the form.
        return this.state.newOpen && !!(this.state.name.trim() || this.state.about.trim());
    }

    closeNew() {
        leave(this.unsaved(), () => { if (!this.gone) this.setState({newOpen: false, name: "", about: "", failed: null}); });
    }

    componentDidUpdate(prevProps) {
        if (prevProps.authToken !== this.props.authToken) this.fetch();
    }

    componentWillUnmount() {
        this.gone = true;
        clearInterval(this.timer);
        this.unwatch();
        this.offStarred();
    }

    async fetch() {
        try {
            const token = this.props.authToken;
            if (this.props.items) return;
            const [open, own, liked] = await Promise.all([publicRooms(token), token ? myRooms(token) : [],
                token ? starredRooms(token).catch(() => []) : []]);
            if (this.gone || !Array.isArray(open) || !Array.isArray(own) || !Array.isArray(liked)) return;
            // The user's own first, then their favourites, then the rest; in each, those that are live first.
            const notIn = (...lists) => (room) => !lists.some((list) => list.some((other) => other.key === room.key));
            const favourites = liked.filter(notIn(own));
            const rest = open.filter(notIn(own, favourites));
            const liveFirst = (list) => [...list.filter((room) => room.live), ...list.filter((room) => !room.live)];
            this.setState({rooms: [...liveFirst(own), ...liveFirst(favourites), ...liveFirst(rest)]});
        } catch (error) {
            // The server may have no rooms: then there is no list.
        }
    }

    reorder(rows) {
        // As their owner has put them: shown at once, and kept.
        if (this.props.onReorder) this.props.onReorder(rows);
        const headers = this.props.authToken ? {'Authorization': `Bearer ${this.props.authToken}`} : {};
        axios.put(this.props.orderAddress, {keys: rows.map((room) => room.key)}, {headers}).catch(() => {});
    }

    async make() {
        const name = this.state.name.trim();
        if (!name) return;
        try {
            const room = await makeRoom(this.props.authToken, name, this.state.isPublic, this.state.about.trim());
            this.props.history.push(`/rooms/${room.key}`);
        } catch (error) {
            const full = error.response && error.response.status === 409;
            this.setState({failed: full ? "You have as many rooms as one person can." : "The room could not be made."});
        }
    }
}

export default withRouter(RoomList);
