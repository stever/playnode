import React from "react";
import * as PropTypes from "prop-types";

export const PAGE_SIZE = 20;

// The end of a list that is fetched a part at a time: when it comes into view, the next part is asked for,
// so that the list grows as it is scrolled. It shows a line while more is coming, and nothing at the end.
export default class LoadMore extends React.Component {

    static propTypes = {
        more: PropTypes.bool.isRequired, // Whether there is more of the list to fetch.
        onMore: PropTypes.func.isRequired, // Called to fetch it. It may be called again before that is done.
    };

    constructor(props) {
        super(props);
        this.element = React.createRef();
    }

    render() {
        return (
            <div ref={this.element} className="load-more">
                {this.props.more ? "More\u2026" : ""}
            </div>
        );
    }

    componentDidMount() {
        this.observer = new IntersectionObserver((entries) => {
            this.seen = entries.some((entry) => entry.isIntersecting);
            if (this.seen && this.props.more) this.props.onMore();
        }, {rootMargin: "300px"});
        this.observer.observe(this.element.current);
    }

    componentDidUpdate() {
        // Still in view after a part has arrived: the window is taller than what has been fetched.
        if (this.seen && this.props.more) this.props.onMore();
    }

    componentWillUnmount() {
        this.observer.disconnect();
    }
}
