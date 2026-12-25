import React from "react";
import * as PropTypes from "prop-types";
import {Link} from "react-router-dom";
import {myMixes, userMixes, mixTime} from "../mixes";
import {recorder} from "../recording";
import {personName} from "../functions";
import StarButton from "./StarButton";
import SortHead, {sortedRows, dragProps} from "./SortHead";
import axios from "axios";

// What a live set is put in order by, for each column.
const VALUES = {
    title: (mix) => mix.title.toLowerCase(),
    by: (mix) => (mix.by ? (mix.by.name || mix.by.handle).toLowerCase() : ""),
    count: (mix) => mix.tracklist.length,
    time: (mix) => mix.length,
    date: (mix) => mix.created,
};

// Live sets, which is what the site calls recorded mixes: the logged-in user's own, the newest first, some of
// which only they can see; or, with a handle, those that the user of that handle has made public. Not shown
// with nothing in it, or where the server keeps no mixes. Given the live sets themselves ("items": someone's
// favourites, whoever made them), it lists those and says who each is by.
export default class MixList extends React.Component {

    static propTypes = {
        title: PropTypes.string.isRequired, // What the list is, over its names.
        authToken: PropTypes.string, // May be null
        handle: PropTypes.string, // Whose public ones to list. Without one, the logged-in user's own.
        items: PropTypes.array, // The live sets to list, in place of fetching any.
        orderAddress: PropTypes.string, // Its owner is looking: rows can be dragged into order, which is kept there.
        onReorder: PropTypes.func, // With items: called with them as they have been put.
        onTotal: PropTypes.func, // Called with how many there are, once that is known.
    };

    state = {
        mixes: null,
        sort: null, // The column it is in order by, or null for the order it came in: its owner's.
        order: null,
    };

    render() {
        const came = this.props.items || this.state.mixes;
        if (!came || came.length === 0) return null;
        const {sort, order} = this.state;
        const mixes = sortedRows(came, sort, order, VALUES);
        const arranging = !!this.props.orderAddress && !sort;
        const columns = [
            {sort: "title", label: this.props.title, className: "col-title", order: "asc"},
            ...(this.props.items ? [{sort: "by", label: "By", className: "col-by", order: "asc"}] : []),
            {sort: "count", label: "Tracks", className: "col-count", order: "desc"},
            {sort: "time", label: "Time", className: "col-time", order: "desc"},
            {sort: "date", label: "Recorded", className: "col-date", order: "desc"},
        ];

        return (
            <div className="remix-list mix-rows">
                <SortHead columns={columns} sort={sort} order={order} onSort={(next) => this.setState(next)}/>
                {mixes.map((mix) => (
                    <div key={mix.key} className={"remix-row" + (arranging ? " movable" : "")}
                         {...(arranging ? dragProps(this, came, mix.key, mix.title, (rows) => this.reorder(rows)) : {})}>
                        <div className="col-title">
                            <div className="row-what">
                                <div className="row-line">
                                    <Link className="row-title" to={`/mixes/${mix.key}`}>{mix.title}</Link>
                                    {!mix.public && <span className="row-badge">Private</span>}
                                </div>
                                {/* What it says about itself, on one line. A row with nothing to say is as tall,
                                    with its name in the middle. */}
                                {mix.about && <div className="row-credit" title={mix.about}>{mix.about}</div>}
                            </div>
                        </div>
                        {this.props.items &&
                        <div className="col-by">
                            {mix.by && <Link to={`/${mix.by.handle}`} title={`@${mix.by.handle}`}>{personName(mix.by)}</Link>}
                        </div>
                        }
                        <div className="col-count">{mix.tracklist.length}</div>
                        <div className="col-time">{mixTime(mix.length)}</div>
                        <div className="col-date">
                            {new Date(mix.created).toLocaleDateString(undefined, {day: "numeric", month: "short", year: "numeric"})}
                        </div>
                        <div className="col-star"><StarButton kind="mixes" id={mix.key} size={22}/></div>
                    </div>
                ))}
            </div>
        );
    }

    componentDidMount() {
        this.fetch();
        // A mix that has just been recorded is saved a moment after the recording ends.
        this.off = recorder.on(() => setTimeout(() => this.fetch(), 1500));
    }

    componentDidUpdate(prevProps) {
        if (prevProps.authToken !== this.props.authToken || prevProps.handle !== this.props.handle) {
            if (prevProps.handle !== this.props.handle) this.setState({mixes: null});
            this.fetch();
        }
    }

    componentWillUnmount() {
        this.gone = true;
        this.off();
    }

    reorder(rows) {
        // As its owner has put them: shown at once, and kept.
        if (this.props.items) {
            if (this.props.onReorder) this.props.onReorder(rows);
        } else {
            this.setState({mixes: rows});
        }
        const headers = this.props.authToken ? {'Authorization': `Bearer ${this.props.authToken}`} : {};
        axios.put(this.props.orderAddress, {keys: rows.map((mix) => mix.key)}, {headers}).catch(() => {});
    }

    async fetch() {
        const {handle, authToken} = this.props;
        if (this.props.items) return;
        try {
            const mixes = handle ? await userMixes(handle, authToken) : await myMixes(authToken);
            if (this.gone || handle !== this.props.handle || !Array.isArray(mixes)) return;
            this.setState({mixes});
            if (this.props.onTotal) this.props.onTotal(mixes.length);
        } catch (error) {
            // The server may keep no mixes: then there is no list.
        }
    }
}
