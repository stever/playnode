import React from "react";
import * as PropTypes from "prop-types";
import classNames from "classnames";
import UpIcon from "@material-ui/icons/ArrowDropUp";
import DownIcon from "@material-ui/icons/ArrowDropDown";

// The headings of a list whose rows are all there, which a press puts in order by: one way, the other, and
// on the third press back to the order the list came in, which may be one its owner put it in. With that
// order showing, its owner can drag the rows (see dragProps).
export default class SortHead extends React.Component {

    static propTypes = {
        columns: PropTypes.array.isRequired, // [{sort, label, className, order}]: order is the way it goes first.
        sort: PropTypes.string, // The column the list is in order by, or null for the order it came in.
        order: PropTypes.string, // "asc" or "desc"
        onSort: PropTypes.func.isRequired, // Called with {sort, order}.
    };

    render() {
        const {columns, sort, order} = this.props;
        return (
            <div className="remix-head noselect">
                {columns.map((column) => {
                    const press = () => this.props.onSort(nextSort({sort, order}, column));
                    return (
                        <span key={column.sort} role="button" tabIndex={0}
                              className={classNames(column.className, {sorted: sort === column.sort})}
                              title={sort === column.sort && order !== column.order ? "Back to the order it was in" : "Put in order by this"}
                              onClick={press} onKeyDown={(e) => { if (e.key === "Enter") press(); }}>
                            {column.label}
                            {/* Kept in its place when not shown, so that the headings do not move. */}
                            {(sort === column.sort ? order : column.order) === "asc"
                                ? <UpIcon style={{visibility: sort === column.sort ? undefined : "hidden"}}/>
                                : <DownIcon style={{visibility: sort === column.sort ? undefined : "hidden"}}/>}
                        </span>
                    );
                })}
                <span className="col-star"/>
            </div>
        );
    }
}

// What a press on a column's heading makes of the order: that column the way it goes first, then the other
// way, then no column.
export function nextSort({sort, order}, column) {
    if (sort !== column.sort) return {sort: column.sort, order: column.order};
    if (order === column.order) return {sort: column.sort, order: order === "asc" ? "desc" : "asc"};
    return {sort: null, order: null};
}

// The rows in order by a column: `values` gives, for each column, what a row is put in order by.
export function sortedRows(rows, sort, order, values) {
    if (!sort || !values[sort]) return rows;
    const value = values[sort];
    const way = order === "asc" ? 1 : -1;
    return [...rows].sort((a, b) => (value(a) < value(b) ? -1 : value(a) > value(b) ? 1 : 0) * way);
}

// What makes a row one that can be dragged onto another of its list, to be put where that one is. `holder`
// keeps which row is being dragged; `onMove` is called with the rows as they then are.
export function dragProps(holder, rows, key, name, onMove) {
    return {
        draggable: true,
        title: "Drag to put in order",
        onDragStart: (e) => {
            holder.dragged = key;
            e.dataTransfer.effectAllowed = "move";
            e.dataTransfer.setData("text/plain", name); // Some browsers will not drag without it.
        },
        onDragOver: (e) => { if (holder.dragged != null) e.preventDefault(); },
        onDrop: (e) => {
            e.preventDefault();
            const from = rows.findIndex((row) => row.key === holder.dragged);
            const to = rows.findIndex((row) => row.key === key);
            holder.dragged = null;
            if (from < 0 || to < 0 || from === to) return;
            const moved = rows.slice();
            moved.splice(to, 0, moved.splice(from, 1)[0]);
            onMove(moved);
        },
        onDragEnd: () => { holder.dragged = null; },
    };
}
