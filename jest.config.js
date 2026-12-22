module.exports = {
    // These dependencies publish ES modules consumed by the announcement renderer.
    transformIgnorePatterns: [
        '/node_modules/(?!(@hms-dbmi-bgm/shared-portal-components|react-jsx-parser)/)',
    ],
};
