const path = require('path');
const webpack = require('webpack');

module.exports = env => {
    const isProduction = env && env.production ? env.production : false;
    const srcFolder = path.join(isProduction ? 'es5' : 'src');
    const entryPath = path.join(__dirname, srcFolder);
    const outputFile = 'bundle.js';
    const mainScript = 'index.js';

    const plugins = [];
    const loaders = [];

    if (!isProduction) {

        plugins.push(
            // fix "process is not defined" error:
            // (do "npm install process" before running the build)
            new webpack.ProvidePlugin({
              // With its ending: modules that are strict about addresses (CodeMirror's parser) ask for it so.
              process: 'process/browser.js',
            })
        );

        loaders.push({
            test: /\.jsx?$/,
            exclude: /node_modules/,
            use: {
                loader: 'babel-loader',
                options: {
                    presets: [
                        '@babel/preset-env',
                        '@babel/preset-react'
                    ],
                    plugins: [
                        "@babel/plugin-transform-runtime"
                    ]
                }
            }
        });
    }

    return {
        mode: isProduction ? 'production' : 'development',
        devtool: isProduction ? false : 'source-map',
        output: {
            path: path.join(__dirname, 'static', 'dist'),
            filename: outputFile,
            publicPath: 'static/dist/'
        },
        entry: path.join(entryPath, mainScript),
        module: {rules: loaders},
        plugins: plugins,
        performance: {hints: false},
        watchOptions: {}
    };
};
