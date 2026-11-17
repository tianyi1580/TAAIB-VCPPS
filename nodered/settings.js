/**
 * This is the default settings file provided by Node-RED.
 *
 * It can contain any valid JavaScript code that will get run when Node-RED
 * is started.
 *
 * Lines that start with // are commented out.
 * Each entry should be separated from the entries above and below by a comma ','
 *
 * For more information about individual settings, refer to the documentation:
 *    https://nodered.org/docs/user-guide/runtime/configuration
 *
 * The settings are split into the following sections:
 *  - Flow File and User Directory Settings
 *  - Security
 *  - Server Settings
 *  - Runtime Settings
 *  - Editor Settings
 *  - Node Settings
 *
 *
 **/

module.exports = {

/*******************************************************************************
 * Flow File and User Directory Settings
 *  - flowFile
 *  - credentialSecret
 *  - flowFilePretty
 *  - userDir
 *  - nodesDir
 ******************************************************************************/

    /** The file containing the flows. If not set, defaults to flows_<hostname>.json **/
    flowFile: 'flows.json',

    /** By default, credentials are encrypted in storage using a generated key. To
     * specify your own secret, set the following property.
     * If you want to disable encryption of credentials, set this property to false.
     * Note: once you set this property, do not change it - doing so will prevent
     * node-red from being able to decrypt your existing credentials and they will be
     * lost.
     */
    credentialSecret: "d3905162de5b16a887beb49aac1d2c5b3a6ecac92c01ef01c1eb1af76154a49a",

    /** By default, the flow JSON will be formatted over multiple lines making
     * it easier to compare changes when using version control.
     * To disable pretty-printing of the JSON set the following property to false.
     */
    flowFilePretty: true,

    /** By default, all user data is stored in a directory called `.node-red` under
     * the user's home directory. To use a different location, the following
     * property can be used
     */
    //userDir: '/home/nol/.node-red/',

    /** Node-RED scans the `nodes` directory in the userDir to find local node files.
     * The following property can be used to specify an additional directory to scan.
     */
    //nodesDir: '/home/nol/.node-red/
    nodesDir: '/data/nodes',


/*******************************************************************************
 * Security
 *  - adminAuth
 *  - https
 *  - httpsRefreshInterval
 *  - requireHttps
 *  - httpNodeAuth
 *  - httpStaticAuth
 ******************************************************************************/

    /** No adminAuth — credentials type always shows Username/Password and does not SSO
     * from oauth2-proxy. Gate editor/admin with middleware (platform_super_admin).
     * Tenant apps (/preprocessing, /dashboard, /plc-logic) are not under httpAdmin*.
     */
    // adminAuth: disabled — see admin-auth-keycloak.js

    httpAdminMiddleware: require('./admin-auth-keycloak.js').httpAdminMiddleware,

    /** The following property can be used to enable HTTPS
     * This property can be either an object, containing both a (private) key
     * and a (public) certificate, or a function that returns such an object.
     * See http://nodejs.org/api/https.html#https_https_createserver_options_requestlistener
     * for details of its contents.
     */

    /** Option 1: static object */
    //https: {
    //  key: require("fs").readFileSync('privkey.pem'),
    //  cert: require("fs").readFileSync('cert.pem')
    //},

    /** Option 2: function that returns the HTTP configuration object */
    // https: function() {
    //     // This function should return the options object, or a Promise
    //     // that resolves to the options object
    //     return {
    //         key: require("fs").readFileSync('privkey.pem'),
    //         cert: require("fs").readFileSync('cert.pem')
    //     }
    // },

    /** If the `https` setting is a function, the following setting can be used
     * to set how often, in hours, the function will be called. That can be used
     * to refresh any certificates.
     */
    //httpsRefreshInterval : 12,

    /** The following property can be used to cause insecure HTTP connections to
     * be redirected to HTTPS.
     */
    //requireHttps: true,

    /** To password protect the node-defined HTTP endpoints (httpNodeRoot),
     * including node-red-dashboard, or the static content (httpStatic), the
     * following properties can be used.
     * The `pass` field is a bcrypt hash of the password.
     * See https://nodered.org/docs/security.html#generating-the-password-hash
     */
    //httpNodeAuth: {user:"user",pass:"$2a$08$zZWtXTja0fB1pzD4sHCMyOCMYz2Z6dNbM6tl8sJogENOMcxWV9DN."},
    //httpStaticAuth: {user:"user",pass:"$2a$08$zZWtXTja0fB1pzD4sHCMyOCMYz2Z6dNbM6tl8sJogENOMcxWV9DN."},

/*******************************************************************************
 * Server Settings
 *  - uiPort
 *  - uiHost
 *  - apiMaxLength
 *  - httpServerOptions
 *  - httpAdminRoot
 *  - httpAdminMiddleware
 *  - httpNodeRoot
 *  - httpNodeCors
 *  - httpNodeMiddleware
 *  - httpStatic
 *  - httpStaticRoot
 ******************************************************************************/

    /** the tcp port that the Node-RED web server is listening on */
    uiPort: process.env.PORT || 1880,

    /** By default, the Node-RED UI accepts connections on all IPv4 interfaces.
     * To listen on all IPv6 addresses, set uiHost to "::",
     * The following property can be used to listen on a specific interface. For
     * example, the following would only allow connections from the local machine.
     */
    //uiHost: "127.0.0.1",

    /** The maximum size of HTTP request that will be accepted by the runtime api.
     * Default: 5mb
     */
    apiMaxLength: '1024mb',

    // Raise uibuilder socket payload limit (e.g. larger draft data/messages)
    uibuilder: {
        socketOptions: {
            maxHttpBufferSize: 10 * 1024 * 1024 // 10 MB
        }
    },

    /** The following property can be used to pass custom options to the Express.js
     * server used by Node-RED. For a full list of available options, refer
     * to http://expressjs.com/en/api.html#app.settings.table
     */
    //httpServerOptions: { },

    /** By default, the Node-RED UI is available at http://localhost:1880/
     * The following property can be used to specify a different root path.
     * If set to false, this is disabled.
     */
    //httpAdminRoot: '/admin',

    /** The following property can be used to add a custom middleware function
     * in front of all admin http routes. For example, to set custom http
     * headers. It can be a single function or an array of middleware functions.
     */
    // httpAdminMiddleware: function(req,res,next) {
    //    // Set the X-Frame-Options header to limit where the editor
    //    // can be embedded
    //    //res.set('X-Frame-Options', 'sameorigin');
    //    next();
    // },


    /** Some nodes, such as HTTP In, can be used to listen for incoming http requests.
     * By default, these are served relative to '/'. The following property
     * can be used to specify a different root path. If set to false, this is
     * disabled.
     */
    //httpNodeRoot: '/red-nodes',

    /** The following property can be used to configure cross-origin resource sharing
     * in the HTTP nodes.
     * See https://github.com/troygoode/node-cors#configuration-options for
     * details on its contents. The following is a basic permissive set of options:
     */
    //httpNodeCors: {
    //    origin: "*",
    //    methods: "GET,PUT,POST,DELETE"
    //},
    httpNodeCors: {
        origin: "*", // Or use: origin: "https://client.tiemac.com"
        methods: "GET,PUT,POST,DELETE,OPTIONS",
        allowedHeaders: "Content-Type,Authorization",
        credentials: true
    },

    /** If you need to set an http proxy please set an environment variable
     * called http_proxy (or HTTP_PROXY) outside of Node-RED in the operating system.
     * For example - http_proxy=http://myproxy.com:8080
     * (Setting it here will have no effect)
     * You may also specify no_proxy (or NO_PROXY) to supply a comma separated
     * list of domains to not proxy, eg - no_proxy=.acme.co,.acme.co.uk
     */

    /** The following property can be used to add a custom middleware function
     * in front of all http in nodes. This allows custom authentication to be
     * applied to all http in nodes, or any other sort of common request processing.
     * It can be a single function or an array of middleware functions.
     */
    //httpNodeMiddleware: function(req,res,next) {
    //    // Handle/reject the request, or pass it on to the http in node by calling next();
    //    // Optionally skip our rawBodyParser by setting this to true;
    //    //req.skipRawBodyParser = true;
    //    next();
    //},

    /** When httpAdminRoot is used to move the UI to a different root path, the
     * following property can be used to identify a directory of static content
     * that should be served at http://localhost:1880/.
     * When httpStaticRoot is set differently to httpAdminRoot, there is no need
     * to move httpAdminRoot
     */
    //httpStatic: '/home/nol/node-red-static/', //single static source
    /**
     *  OR multiple static sources can be created using an array of objects...
     *  Each object can also contain an options object for further configuration.
     *  See https://expressjs.com/en/api.html#express.static for available options.
     */
    //httpStatic: [
    //    {path: '/home/nol/pics/',    root: "/img/"},
    //    {path: '/home/nol/reports/', root: "/doc/"},
    //    {path: '/home/nol/videos/',  root: "/vid/", options: {maxAge: '1d'}}
    //],

    /**
     * All static routes will be appended to httpStaticRoot
     * e.g. if httpStatic = "/home/nol/docs" and  httpStaticRoot = "/static/"
     *      then "/home/nol/docs" will be served at "/static/"
     * e.g. if httpStatic = [{path: '/home/nol/pics/', root: "/img/"}]
     *      and httpStaticRoot = "/static/"
     *      then "/home/nol/pics/" will be served at "/static/img/"
     */
    //httpStaticRoot: '/static/',

/*******************************************************************************
 * Runtime Settings
 *  - lang
 *  - runtimeState
 *  - diagnostics
 *  - logging
 *  - contextStorage
 *  - exportGlobalContextKeys
 *  - externalModules
 ******************************************************************************/

    /** Uncomment the following to run node-red in your preferred language.
     * Available languages include: en-US (default), ja, de, zh-CN, zh-TW, ru, ko
     * Some languages are more complete than others.
     */
    // lang: "de",

    /** Configure diagnostics options
     * - enabled:  When `enabled` is `true` (or unset), diagnostics data will
     *   be available at http://localhost:1880/diagnostics
     * - ui: When `ui` is `true` (or unset), the action `show-system-info` will
     *   be available to logged in users of node-red editor
    */
    diagnostics: {
        /** enable or disable diagnostics endpoint. Must be set to `false` to disable */
        enabled: true,
        /** enable or disable diagnostics display in the node-red editor. Must be set to `false` to disable */
        ui: true,
    },
    /** Configure runtimeState options
     * - enabled:  When `enabled` is `true` flows runtime can be Started/Stopped
     *   by POSTing to available at http://localhost:1880/flows/state
     * - ui: When `ui` is `true`, the action `core:start-flows` and
     *   `core:stop-flows` will be available to logged in users of node-red editor
     *   Also, the deploy menu (when set to default) will show a stop or start button
     */
    runtimeState: {
        /** enable or disable flows/state endpoint. Must be set to `false` to disable */
        enabled: false,
        /** show or hide runtime stop/start options in the node-red editor. Must be set to `false` to hide */
        ui: false,
    },
    /** Configure the logging output */
    logging: {
        /** Only console logging is currently supported */
        console: {
            /** Level of logging to be recorded. Options are:
             * fatal - only those errors which make the application unusable should be recorded
             * error - record errors which are deemed fatal for a particular request + fatal errors
             * warn - record problems which are non fatal + errors + fatal errors
             * info - record information about the general running of the application + warn + error + fatal errors
             * debug - record information which is more verbose than info + info + warn + error + fatal errors
             * trace - record very detailed logging + debug + info + warn + error + fatal errors
             * off - turn off all logging (doesn't affect metrics or audit)
             */
            level: "info",
            /** Whether or not to include metric events in the log output */
            metrics: false,
            /** Whether or not to include audit events in the log output */
            audit: false
        }
    },

    /** Context Storage
     * The following property can be used to enable context storage. The configuration
     * provided here will enable file-based context that flushes to disk every 30 seconds.
     * Refer to the documentation for further options: https://nodered.org/docs/api/context/
     */
    //contextStorage: {
    //    default: {
    //        module:"localfilesystem"
    //    },
    //},

    /** `global.keys()` returns a list of all properties set in global context.
     * This allows them to be displayed in the Context Sidebar within the editor.
     * In some circumstances it is not desirable to expose them to the editor. The
     * following property can be used to hide any property set in `functionGlobalContext`
     * from being list by `global.keys()`.
     * By default, the property is set to false to avoid accidental exposure of
     * their values. Setting this to true will cause the keys to be listed.
     */
    exportGlobalContextKeys: false,

    /** Configure how the runtime will handle external npm modules.
     * This covers:
     *  - whether the editor will allow new node modules to be installed
     *  - whether nodes, such as the Function node are allowed to have their
     * own dynamically configured dependencies.
     * The allow/denyList options can be used to limit what modules the runtime
     * will install/load. It can use '*' as a wildcard that matches anything.
     */
    externalModules: {
        // autoInstall: false,   /** Whether the runtime will attempt to automatically install missing modules */
        // autoInstallRetry: 30, /** Interval, in seconds, between reinstall attempts */
        // palette: {              /** Configuration for the Palette Manager */
        //     allowInstall: true, /** Enable the Palette Manager in the editor */
        //     allowUpdate: true,  /** Allow modules to be updated in the Palette Manager */
        //     allowUpload: true,  /** Allow module tgz files to be uploaded and installed */
        //     allowList: ['*'],
        //     denyList: [],
        //     allowUpdateList: ['*'],
        //     denyUpdateList: []
        // },
        // modules: {              /** Configuration for node-specified modules */
        //     allowInstall: true,
        //     allowList: [],
        //     denyList: []
        // }
    },


/*******************************************************************************
 * Editor Settings
 *  - disableEditor
 *  - editorTheme
 ******************************************************************************/

    /** The following property can be used to disable the editor. The admin API
     * is not affected by this option. To disable both the editor and the admin
     * API, use either the httpRoot or httpAdminRoot properties
     */
    //disableEditor: false,

    /** Customising the editor
     * See https://nodered.org/docs/user-guide/runtime/configuration#editor-themes
     * for all available options.
     */
    editorTheme: {
        /** The following property can be used to set a custom theme for the editor.
         * See https://github.com/node-red-contrib-themes/theme-collection for
         * a collection of themes to chose from.
         */
        //theme: "",

        /** To disable the 'Welcome to Node-RED' tour that is displayed the first
         * time you access the editor for each release of Node-RED, set this to false
         */
        //tours: false,

        palette: {
            /** The following property can be used to order the categories in the editor
             * palette. If a node's category is not in the list, the category will get
             * added to the end of the palette.
             * If not set, the following default order is used:
             */
            //categories: ['subflows', 'common', 'function', 'network', 'sequence', 'parser', 'storage'],
        },

        projects: {
            /** To enable the Projects feature, set this value to true */
            enabled: false,
            workflow: {
                /** Set the default projects workflow mode.
                 *  - manual - you must manually commit changes
                 *  - auto - changes are automatically committed
                 * This can be overridden per-user from the 'Git config'
                 * section of 'User Settings' within the editor
                 */
                mode: "manual"
            }
        },

        codeEditor: {
            /** Select the text editor component used by the editor.
             * As of Node-RED V3, this defaults to "monaco", but can be set to "ace" if desired
             */
            lib: "monaco",
            options: {
                /** The follow options only apply if the editor is set to "monaco"
                 *
                 * theme - must match the file name of a theme in
                 * packages/node_modules/@node-red/editor-client/src/vendor/monaco/dist/theme
                 * e.g. "tomorrow-night", "upstream-sunburst", "github", "my-theme"
                 */
                // theme: "vs",
                /** other overrides can be set e.g. fontSize, fontFamily, fontLigatures etc.
                 * for the full list, see https://microsoft.github.io/monaco-editor/docs.html#interfaces/editor.IStandaloneEditorConstructionOptions.html
                 */
                //fontSize: 14,
                //fontFamily: "Cascadia Code, Fira Code, Consolas, 'Courier New', monospace",
                //fontLigatures: true,
            }
        },

        markdownEditor: {
            mermaid: {
                /** enable or disable mermaid diagram in markdown document
                 */
                enabled: true
            }
        },

    },

/*******************************************************************************
 * Node Settings
 *  - fileWorkingDirectory
 *  - functionGlobalContext
 *  - functionExternalModules
 *  - functionTimeout
 *  - nodeMessageBufferMaxLength
 *  - ui (for use with Node-RED Dashboard)
 *  - debugUseColors
 *  - debugMaxLength
 *  - execMaxBufferSize
 *  - httpRequestTimeout
 *  - mqttReconnectTime
 *  - serialReconnectTime
 *  - socketReconnectTime
 *  - socketTimeout
 *  - tcpMsgQueueSize
 *  - inboundWebSocketTimeout
 *  - tlsConfigDisableLocalFiles
 *  - webSocketNodeVerifyClient
 ******************************************************************************/

    /** The working directory to handle relative file paths from within the File nodes
     * defaults to the working directory of the Node-RED process.
     */
    //fileWorkingDirectory: "",

    /** Allow the Function node to load additional npm modules directly */
    functionExternalModules: true,

    /** Default timeout, in seconds, for the Function node. 0 means no timeout is applied */
    functionTimeout: 0,

    /** The following property can be used to set predefined values in Global Context.
     * This allows extra node modules to be made available with in Function node.
     * For example, the following:
     *
     *    functionGlobalContext: { os:require('os') }
     * will allow the `os` module to be accessed in a Function node using:
     *    global.get("os")
     */
    functionGlobalContext: {
        // os:require('os'),
    },

    /** The maximum number of messages nodes will buffer internally as part of their
     * operation. This applies across a range of nodes that operate on message sequences.
     * defaults to no limit. A value of 0 also means no limit is applied.
     */
    //nodeMessageBufferMaxLength: 0,

    /** If you installed the optional node-red-dashboard you can set it's path
     * relative to httpNodeRoot
     * Other optional properties include
     *  readOnly:{boolean},
     *  middleware:{function or array}, (req,res,next) - http middleware
     *  ioMiddleware:{function or array}, (socket,next) - socket.io middleware
     */
    //ui: { path: "ui" },

    /** Colourise the console output of the debug node */
    //debugUseColors: true,

    /** The maximum length, in characters, of any message sent to the debug sidebar tab */
    debugMaxLength: 100000,

    /** Maximum buffer size for the exec node. Defaults to 10Mb */
    //execMaxBufferSize: 10000000,

    /** Timeout in milliseconds for HTTP request connections. Defaults to 120s */
    //httpRequestTimeout: 120000,

    /** Retry time in milliseconds for MQTT connections */
    mqttReconnectTime: 15000,

    /** Retry time in milliseconds for Serial port connections */
    serialReconnectTime: 15000,

    /** Retry time in milliseconds for TCP socket connections */
    //socketReconnectTime: 10000,

    /** Timeout in milliseconds for TCP server socket connections. Defaults to no timeout */
    //socketTimeout: 120000,

    /** Maximum number of messages to wait in queue while attempting to connect to TCP socket
     * defaults to 1000
     */
    //tcpMsgQueueSize: 2000,

    /** Timeout in milliseconds for inbound WebSocket connections that do not
     * match any configured node. Defaults to 5000
     */
    //inboundWebSocketTimeout: 5000,

    /** To disable the option for using local files for storing keys and
     * certificates in the TLS configuration node, set this to true.
     */
    //tlsConfigDisableLocalFiles: true,

    /** The following property can be used to verify WebSocket connection attempts.
     * This allows, for example, the HTTP request headers to be checked to ensure
     * they include valid authentication information.
     */
    //webSocketNodeVerifyClient: function(info) {
    //    /** 'info' has three properties:
    //    *   - origin : the value in the Origin header
    //    *   - req : the HTTP request
    //    *   - secure : true if req.connection.authorized or req.connection.encrypted is set
    //    *
    //    * The function should return true if the connection should be accepted, false otherwise.
    //    *
    //    * Alternatively, if this function is defined to accept a second argument, callback,
    //    * it can be used to verify the client asynchronously.
    //    * The callback takes three arguments:
    //    *   - result : boolean, whether to accept the connection or not
    //    *   - code : if result is false, the HTTP error status to return
    //    *   - reason: if result is false, the HTTP reason string to return
    //    */
    //},
}

/* ==========================================================================
 * TAAIB CP05 / CP06 / CP07 host hooks  (ADDED - everything above is unchanged)
 * --------------------------------------------------------------------------
 * Adds, without changing any existing setting:
 *   - RED.settings.taaibAddendum*         (CP05 "Addendum 2 Advanced Import")
 *   - RED.settings.taaibGroup2*           (CP06 Evidence Collector + Engine UI Gateway)
 *   - RED.settings.taaibCanonicalPromotionHooks (CP07 callbacks, not used by any node)
 *   - uibuilder.hooks.{clientDetails,msgReceived,msgSending} (verified session + unicast replies)
 *   - functionGlobalContext.taaibUnicast  (only for the optional "TAAIB unicast guard" node)
 *   - functionGlobalContext.taaibAuth     (PLC Logic auth gate: taaibAuth.authorize(msg, op, vcppsId))
 * Rules: generic for every simulation, every error = "no" (fail closed),
 * Group 2 execution/operational packs are never enabled from here,
 * taaibGroup2UiControl / taaibGroup2Replay are deliberately NOT provided.
 * Startup never depends on Mongo: the driver is loaded lazily on first use.
 * Env: see HOOKS_README.md (TAAIB_MONGO_URI, TAAIB_IDENTITY_MODE, ...).
 * ========================================================================== */
function createTaaibHostHooks(opts) {
    'use strict';
    opts = opts || {};
    const crypto = require('crypto');
    const zlib = require('zlib');
    const path = require('path');
    const fs = require('fs');
    const env = opts.env || process.env;
    const log = opts.logger || console;
    const now = typeof opts.now === 'function' ? opts.now : Date.now;

    const FILTER = /^[a-zA-Z0-9_.:|-]{1,128}$/;
    const REQUEST_ID = /^[A-Za-z0-9._:-]{1,96}$/;
    const PERM = {
        importRead: 'smart-manufacturing:import:read',
        importCommit: 'smart-manufacturing:import:commit',
        importDelete: 'smart-manufacturing:import:delete',
        engineRead: 'smart-manufacturing:engine:read'
    };
    const COL = {
        drafts: env.TAAIB_DRAFTS_COLLECTION || 'taaib_addendum2_drafts',
        audit: env.TAAIB_AUDIT_COLLECTION || 'taaib_audit_log',
        mappings: env.TAAIB_MAPPINGS_COLLECTION || 'taaib_rule_mappings',
        approvals: env.TAAIB_APPROVALS_COLLECTION || 'taaib_group2_approvals',
        startup: env.TAAIB_STARTUP_CANDIDATES_COLLECTION || 'taaib_startup_candidates'
    };
    const GROUP2_FIELDS = ['group2ExecutionPack', 'group2OperationalPack', 'group2ConfigHash', 'group2ScaffoldRevision', 'group2PromotionEvidence'];
    const RUNTIME_FIELDS = new Set(['currentValue', 'lastUpdated', 'directionState', 'lastValue', 'updatedAt']);
    const MAX_SESSIONS = 5000, MAX_ROUTES = 20000, ROUTE_TTL_MS = 10 * 60 * 1000, SCOPE_CACHE_MS = 60 * 1000;
    const ADDENDUM_MODULE = 'node-red-contrib-taaib-addendum2-import/code/integrations/group2/addendum';
    const list = (s, d) => String(s || d).split(',').map((x) => x.trim()).filter(Boolean);
    const issuer = (env.KEYCLOAK_ISSUER_URL || 'https://keycloak.tiemac.com/realms/TAAIBRealm').replace(/\/+$/, '');
    const cfg = {
        disabled: env.TAAIB_HOOKS_ENABLED === 'false',
        mongoUri: env.TAAIB_MONGO_URI || '',
        dbName: env.TAAIB_MONGO_DB || 'vcpps',
        vcppsCollection: env.TAAIB_VCPPS_COLLECTION || 'vcpps',
        depsDirs: list(env.TAAIB_DEPS_DIR, '/data/taaib-deps'),
        // keycloak-prefer (default): token wins, no token -> old vcpps-url trust + log. keycloak: token required.
        identityMode: ['vcpps-url', 'keycloak'].includes(env.TAAIB_IDENTITY_MODE) ? env.TAAIB_IDENTITY_MODE : env.TAAIB_IDENTITY_MODE && env.TAAIB_IDENTITY_MODE !== 'keycloak-prefer' ? 'keycloak' : 'keycloak-prefer',
        allowDelete: env.TAAIB_IMPORT_ALLOW_DELETE === 'true',
        issuer,
        jwksUrl: env.TAAIB_JWKS_URL || issuer + '/protocol/openid-connect/certs',
        audience: env.TAAIB_JWT_AUDIENCE || '',
        azp: list(env.TAAIB_JWT_AZP, ''),
        roleClient: env.TAAIB_ROLE_CLIENT || '',
        uibUrls: new Set(list(env.TAAIB_UIB_URLS, 'plc-logic')),
        sessionMaxAgeMs: Number(env.TAAIB_SESSION_MAX_AGE_MS) > 0 ? Number(env.TAAIB_SESSION_MAX_AGE_MS) : 3600 * 1000,
        membersCollection: env.TAAIB_TENANT_USERS_COLLECTION || 'subscription_tenant_users',
        tenantsCollection: env.TAAIB_TENANTS_COLLECTION || 'subscription_tenants',
        roles: {
            superAdmin: env.TAAIB_SUPER_ROLE || 'platform_super_admin'
        },
        superAnyVcpps: env.TAAIB_SUPERADMIN_ANY_VCPPS !== 'false'
    };

    function fail(code, message) { return Object.assign(new Error(message || code), { code }); }
    const clean = (v) => (typeof v === 'string' ? v.trim() : typeof v === 'number' && Number.isFinite(v) ? String(v) : '');
    const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
    function stable(v) {
        if (Array.isArray(v)) return '[' + v.map(stable).join(',') + ']';
        if (isObj(v)) return '{' + Object.keys(v).sort().filter((k) => v[k] !== undefined).map((k) => JSON.stringify(k) + ':' + stable(v[k])).join(',') + '}';
        return JSON.stringify(v === undefined ? null : v);
    }
    const sha256 = (v) => crypto.createHash('sha256').update(typeof v === 'string' ? v : stable(v)).digest('hex');
    const gz = (v) => zlib.gzipSync(Buffer.from(JSON.stringify(v)));
    function ungz(b) {
        if (!b) return null;
        // Accepts Buffer, Uint8Array views (bson 5/6 Binary.buffer) and legacy Binary objects.
        const view = (u) => Buffer.from(u.buffer, u.byteOffset, u.byteLength);
        let buf;
        if (Buffer.isBuffer(b)) buf = b;
        else if (b instanceof Uint8Array) buf = view(b);
        else if (b && b._bsontype === 'Binary' && typeof b.value === 'function') buf = Buffer.from(b.value(true));
        else if (b && b.buffer instanceof Uint8Array) buf = view(b.buffer);
        else if (b && Buffer.isBuffer(b.buffer)) buf = b.buffer;
        else throw fail('DRAFT_CORRUPT', 'Stored draft has an unknown binary format');
        return JSON.parse(zlib.gunzipSync(buf).toString('utf8'));
    }
    function guard() { if (cfg.disabled) throw fail('HOOKS_DISABLED', 'TAAIB host hooks are switched off (TAAIB_HOOKS_ENABLED=false)'); }

    /* ---- dependencies: loaded lazily, never at startup ---- */
    const searchDirs = () => [...cfg.depsDirs, '/data', '/usr/src/node-red', __dirname];
    function resolveDep(name, extraFirst) {
        for (const d of [...(extraFirst || []), ...searchDirs()]) { try { return require.resolve(name, { paths: [d] }); } catch (e) { /* next */ } }
        return null;
    }
    function requireDep(name, extraFirst) {
        const p = resolveDep(name, extraFirst);
        if (!p) throw fail('DEPENDENCY_MISSING', name + ' is not installed');
        return require(p);
    }
    function loadMongo() {
        // Prefer the driver that ships with node-red-contrib-mongodb4 (mongodb 6.x); node-red-mongodb brings 2.x.
        const pref = [];
        for (const base of ['/usr/src/node-red/node_modules', '/data/node_modules']) pref.push(path.join(base, 'node-red-contrib-mongodb4'));
        const p = resolveDep('mongodb', pref);
        if (!p) throw fail('DEPENDENCY_MISSING', 'mongodb driver not found');
        let major = 0;
        try {
            let dir = path.dirname(p);
            for (let i = 0; i < 4 && !fs.existsSync(path.join(dir, 'package.json')); i++) dir = path.dirname(dir);
            major = Number(String(JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).version || '0').split('.')[0]);
        } catch (e) { major = 0; }
        if (!(major >= 4)) throw fail('DEPENDENCY_MISSING', 'mongodb driver >= 4 required (found ' + (major || 'unknown') + ')');
        return require(p);
    }
    async function loadJose() {
        const p = resolveDep('jose');
        if (!p) throw fail('DEPENDENCY_MISSING', 'jose is not installed');
        try { return require(p); } catch (e) {
            if (e && (e.code === 'ERR_REQUIRE_ESM' || e.code === 'ERR_REQUIRE_ASYNC_MODULE')) return import(require('url').pathToFileURL(p).href);
            throw e;
        }
    }

    /* ---- mongo ---- */
    let dbPromise = null;
    function db() {
        if (opts.db) return Promise.resolve(opts.db);
        if (!cfg.mongoUri) return Promise.reject(fail('MONGO_NOT_CONFIGURED', 'TAAIB_MONGO_URI is not set'));
        if (!dbPromise) {
            dbPromise = (async () => {
                const { MongoClient } = loadMongo();
                const client = new MongoClient(cfg.mongoUri, { maxPoolSize: 5, serverSelectionTimeoutMS: 5000, appName: 'taaib-host-hooks' });
                await client.connect();
                const d = client.db(cfg.dbName);
                d.collection(COL.audit).createIndex({ tenantId: 1, vcppsId: 1, at: -1 }).catch(() => {});
                d.collection(COL.mappings).createIndex({ tenantId: 1, vcppsId: 1, ruleId: 1 }).catch(() => {});
                d.collection(COL.approvals).createIndex({ tenantId: 1, vcppsId: 1, createdAt: -1 }).catch(() => {});
                return d;
            })();
            dbPromise.catch(() => { dbPromise = null; });
        }
        return dbPromise;
    }
    const col = async (name) => (await db()).collection(name);

    /* ---- boss libraries from the installed CP05 module ---- */
    let intake = null, atomic = null;
    const intakeLib = () => intake || (intake = requireDep(ADDENDUM_MODULE + '/canonical-intake.js'));
    const atomicLib = () => atomic || (atomic = requireDep(ADDENDUM_MODULE + '/cp05-gateway/atomic-host-adapter.js'));

    /* ---- as-built scaffold, projected generically from any vcpps document ---- */
    function buildScaffold(data) {
        const pa = data && data.processAreas;
        const plcs = Array.isArray(data && data.plcs) ? data.plcs : [];
        const cats = { machines: new Map(), sensors: new Map(), actuators: new Map(), processAreas: new Map(), plcs: new Map(), skus: new Map() };
        const conflicts = { machines: [], sensors: [], actuators: [], processAreas: [], plcs: [], skus: [] };
        const add = (cat, item) => {
            const id = clean(item.id);
            const prev = cats[cat].get(id);
            if (!prev) { cats[cat].set(id, Object.assign({}, item, { id })); return; }
            if (stable(prev) !== stable(Object.assign({}, item, { id }))) conflicts[cat].push(Object.assign({}, item, { id }));
        };
        const groups = Array.isArray(pa) ? [['', pa]] : isObj(pa) ? Object.entries(pa) : [];
        for (const [sku, areas] of groups) {
            if (sku) add('skus', { id: sku });
            for (const area of Array.isArray(areas) ? areas : []) {
                if (!isObj(area)) continue;
                const areaId = clean(area.id);
                add('processAreas', { id: areaId });
                const machines = Array.isArray(area.machineries) ? area.machineries : Array.isArray(area.machines) ? area.machines : [];
                // IDs are qualified the same way as the Addendum 2 workbook (Machine_ID "P1.M1",
                // Full_Sensor_Tag "P1.M1.S1", Full_Actuator_Tag "P1.M1.A1"). Raw vCPPS ids (M1, S1)
                // repeat across areas, so they cannot identify an asset on their own.
                // plcId is NOT attached: vCPPS PLC ids ("PLC1") and workbook PLC_IDs ("PLC01") use
                // different conventions and CP02 would flag every row as an owner mismatch.
                for (const m of machines) {
                    if (!isObj(m)) continue;
                    const rawM = clean(m.id);
                    const machineId = rawM.startsWith(areaId + '.') ? rawM : areaId + '.' + rawM;
                    add('machines', { id: machineId, processAreaId: areaId });
                    const q = (x) => { const r = clean(x.id); return r.startsWith(machineId + '.') ? r : machineId + '.' + r; };
                    for (const s of Array.isArray(m.sensors) ? m.sensors : []) if (isObj(s)) add('sensors', { id: q(s), machineId, processAreaId: areaId });
                    for (const a of Array.isArray(m.actuators) ? m.actuators : []) if (isObj(a)) add('actuators', { id: q(a), machineId, processAreaId: areaId });
                }
            }
        }
        for (const p of plcs) if (isObj(p) && clean(p.id)) add('plcs', { id: clean(p.id) });
        const out = {};
        // Duplicates with different content are kept, so CP02 reports them (never silently merged).
        for (const k of Object.keys(cats)) out[k] = [...cats[k].values(), ...conflicts[k]].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
        out.scaffoldRevision = 'scaffold-' + sha256(out).slice(0, 40);
        return out;
    }
    function stripRuntime(v) {
        if (Array.isArray(v)) return v.map(stripRuntime);
        if (!isObj(v)) return v;
        const o = {};
        for (const k of Object.keys(v)) if (!RUNTIME_FIELDS.has(k)) o[k] = stripRuntime(v[k]);
        return o;
    }

    /* ---- Keycloak token (verified once, when the socket connects) ---- */
    // Keys are fetched with Node's own https module (not jose's remote fetch, which timed out
    // inside the Node-RED process while the same request worked from a shell). Last good keys are
    // kept; a failed fetch is retried on the next socket (no stuck state, no Node-RED restart needed).
    const JWKS_MAX_AGE_MS = 10 * 60 * 1000, JWKS_RETRY_MS = 15 * 1000, JWKS_TIMEOUT_MS = Number(env.TAAIB_JWKS_TIMEOUT_MS) > 0 ? Number(env.TAAIB_JWKS_TIMEOUT_MS) : 3000, JWKS_ATTEMPTS = 4;
    const jw = { set: null, at: 0, tryAt: 0, pending: null };
    // Own agent: never shares sockets/agent settings with other Node-RED nodes; IPv4 first.
    let jwksAgent = null;
    function getJson(url, ms) {
        return new Promise((resolve, reject) => {
            const u = new URL(url);
            const lib = u.protocol === 'http:' ? require('http') : require('https');
            if (!jwksAgent) jwksAgent = new lib.Agent({ keepAlive: false, maxSockets: 4 });
            const t0 = Date.now(), steps = [];
            const mark = (n) => steps.push(n + '@' + (Date.now() - t0));
            let done = false;
            const finish = (err, val) => {
                if (done) return; done = true; clearTimeout(timer);
                if (err) { err.message = (err.message || err.code || 'error') + ' [' + steps.join(' ') + ']'; reject(err); } else resolve(val);
            };
            const req = lib.request({
                protocol: u.protocol, hostname: u.hostname, port: u.port || undefined, path: u.pathname + u.search,
                method: 'GET', family: 4, agent: jwksAgent, headers: { accept: 'application/json', 'user-agent': 'taaib-nodered-jwks' }
            }, (res) => {
                mark('response' + res.statusCode);
                if (res.statusCode !== 200) { res.resume(); return finish(fail('JWKS_HTTP_' + res.statusCode, 'JWKS HTTP ' + res.statusCode)); }
                let body = '';
                res.setEncoding('utf8');
                res.on('data', (c) => { body += c; if (body.length > 512 * 1024) { req.destroy(); finish(fail('JWKS_TOO_LARGE', 'JWKS too large')); } });
                res.on('end', () => { mark('end'); try { finish(null, JSON.parse(body)); } catch (e) { finish(fail('ERR_JWKS_INVALID', 'JWKS is not JSON')); } });
                res.on('error', (e) => finish(e));
            });
            req.on('socket', (sock) => {
                mark('socket');
                sock.once('lookup', (e, addr) => mark('lookup' + (e ? '!' + e.code : ':' + addr)));
                sock.once('connect', () => mark('connect'));
                sock.once('secureConnect', () => mark('tls'));
            });
            req.on('error', (e) => finish(e));
            const timer = setTimeout(() => { mark('timeout'); req.destroy(); finish(fail('ERR_JWKS_TIMEOUT', 'JWKS timeout after ' + ms + ' ms')); }, ms);
            req.end();
        });
    }
    // keycloak.tiemac.com sometimes accepts the TCP connection and never answers (seen with plain curl too):
    // short attempts + retry, keys prefetched at start and refreshed in the background.
    async function getJsonRetry(url) {
        let last;
        for (let i = 1; i <= JWKS_ATTEMPTS; i++) {
            try { return await getJson(url, JWKS_TIMEOUT_MS); } catch (e) {
                last = e;
                if (/^JWKS_HTTP_4/.test(String(e && e.code))) break;
            }
        }
        if (last) last.message = (last.message || '') + ' (after ' + JWKS_ATTEMPTS + ' attempts)';
        throw last;
    }
    function refreshKeys(jose) {
        if (!jw.pending) {
            jw.tryAt = Date.now();
            jw.pending = getJsonRetry(cfg.jwksUrl).then((data) => {
                if (!data || !Array.isArray(data.keys)) throw fail('ERR_JWKS_INVALID', 'JWKS has no keys');
                jw.set = jose.createLocalJWKSet(data); jw.at = Date.now();
                return jw.set;
            }).catch((e) => {
                console.warn('[taaib] identity: JWKS fetch failed ' + cfg.jwksUrl + ' code=' + (e && e.code) + ' ' + (e && e.message) + (jw.set ? ' - using last good keys' : ''));
                if (jw.set) return jw.set;
                throw e;
            }).finally(() => { jw.pending = null; });
        }
        return jw.pending;
    }
    function loadKeys(jose, force) {
        const now = Date.now();
        if (!jw.set) return refreshKeys(jose);
        if (force) return now - jw.tryAt < JWKS_RETRY_MS ? Promise.resolve(jw.set) : refreshKeys(jose);
        // stale keys are still served while a refresh runs in the background
        if (now - jw.at >= JWKS_MAX_AGE_MS && now - jw.tryAt >= JWKS_RETRY_MS) refreshKeys(jose).catch(() => {});
        return Promise.resolve(jw.set);
    }
    if (!opts.jwks && cfg.identityMode !== 'vcpps-url' && env.TAAIB_JWKS_PREFETCH !== 'false') {
        const warm = () => loadJose().then((jose) => refreshKeys(jose)).catch(() => {});
        setTimeout(warm, 1000).unref?.();
        setInterval(warm, JWKS_MAX_AGE_MS / 2).unref?.();
    }
    function remoteKeys(jose) {
        return async (header, tok) => {
            const set = await loadKeys(jose, false);
            try { return await set(header, tok); } catch (e) {
                // unknown kid = Keycloak rotated keys: refetch once (rate-limited by JWKS_RETRY_MS)
                if (e && e.code === 'ERR_JWKS_NO_MATCHING_KEY') { const fresh = await loadKeys(jose, true); if (fresh !== set) return fresh(header, tok); }
                throw e;
            }
        };
    }
    let jwks = null;
    async function verifyToken(token) {
        const jose = await loadJose();
        if (!jwks) jwks = opts.jwks || remoteKeys(jose);
        const o = { issuer: cfg.issuer, clockTolerance: 30, algorithms: ['RS256', 'RS384', 'RS512', 'PS256', 'PS384', 'PS512', 'ES256', 'ES384', 'ES512'] };
        if (cfg.audience) o.audience = cfg.audience;
        const { payload } = await jose.jwtVerify(token, jwks, o);
        if (cfg.azp.length && !cfg.azp.includes(payload.azp)) throw fail('AUTH_INVALID', 'azp mismatch');
        const sub = clean(payload.sub);
        if (!FILTER.test(sub)) throw fail('AUTH_INVALID', 'token subject missing');
        const roles = new Set(Array.isArray(payload.realm_access && payload.realm_access.roles) ? payload.realm_access.roles : []);
        const ra = cfg.roleClient && payload.resource_access && payload.resource_access[cfg.roleClient];
        if (ra && Array.isArray(ra.roles)) for (const r of ra.roles) roles.add(r);
        const email = typeof payload.email === 'string' && payload.email.length <= 320 ? payload.email.trim() : '';
        return { sub, email, username: clean(payload.preferred_username) || sub, roles, exp: Number(payload.exp) * 1000 || 0 };
    }
    // AUTH_INVALID: a token arrived but is wrong (always refused). TOKEN_EXPIRED: refused in keycloak mode.
    // AUTH_UNAVAILABLE: we could not check it (jose missing, JWKS unreachable) - keycloak-prefer falls back.
    function tokenErrorCode(e) {
        const c = e && typeof e.code === 'string' ? e.code : '';
        if (c === 'ERR_JWT_EXPIRED') return 'TOKEN_EXPIRED';
        if (c === 'DEPENDENCY_MISSING' || c === 'ERR_JWKS_TIMEOUT' || c === 'ERR_JWKS_INVALID' || c === 'ERR_JOSE_GENERIC') return 'AUTH_UNAVAILABLE';
        if (c === 'AUTH_INVALID' || /^ERR_J(WT|WS|WK|OSE)/.test(c)) return 'AUTH_INVALID';
        return 'AUTH_UNAVAILABLE';
    }
    function tokenFrom(headers) {
        const x = headers['x-forwarded-access-token'];
        if (typeof x === 'string' && x.trim()) return x.trim();
        const a = headers.authorization;
        if (typeof a === 'string' && /^Bearer\s+\S/i.test(a)) return a.replace(/^Bearer\s+/i, '').trim();
        return '';
    }

    /* ---- one server-side session per socket.io connection ---- */
    const bySocket = new WeakMap();
    const byTicket = new Map();
    function createSession(socket) {
        const headers = (socket.request && socket.request.headers) || (socket.handshake && socket.handshake.headers) || {};
        const auth = (socket.handshake && socket.handshake.auth) || {};
        const urlParams = isObj(auth.urlParams) ? auth.urlParams : {};
        const token = cfg.identityMode === 'vcpps-url' ? '' : tokenFrom(headers);
        const identity = token
            ? verifyToken(token).then((id) => Object.assign({ ok: true }, id), (e) => ({ ok: false, code: tokenErrorCode(e), why: clean(e && e.code) || 'error' }))
            : Promise.resolve({ ok: false, code: 'AUTH_REQUIRED' });
        const s = {
            ticket: crypto.randomBytes(32).toString('hex'),
            socketId: clean(socket.id),
            clientId: clean(auth.clientId),
            vcppsId: clean(urlParams.vcppsId || urlParams.vcppsid),
            urlUserId: clean(urlParams.userId || urlParams.userid),
            createdAt: now(),
            identity
        };
        bySocket.set(socket, s);
        byTicket.set(s.ticket, s);
        while (byTicket.size > MAX_SESSIONS) byTicket.delete(byTicket.keys().next().value);
        if (typeof socket.once === 'function') socket.once('disconnect', () => byTicket.delete(s.ticket));
        return s;
    }
    function sessionOf(msg) {
        // msg._client is always (re)written by uibuilder on the server, so the browser cannot forge the ticket.
        const t = msg && isObj(msg._client) && isObj(msg._client.taaib) ? msg._client.taaib.ticket : null;
        const s = typeof t === 'string' ? byTicket.get(t) : null;
        if (!s) return null;
        if (msg._socketId !== undefined && msg._socketId !== s.socketId) return null;
        return s;
    }
    function idLog(s, text) {
        if (!s.logged) s.logged = new Set();
        if (s.logged.has(text) || s.logged.size > 50) return;
        s.logged.add(text);
        if (log.warn) log.warn('[taaib] identity: ' + text + ' (socket ' + s.socketId + ', vcpps ' + (s.vcppsId || '-') + ')');
    }
    // The token decides; the page URL is only used when keycloak-prefer has no usable token.
    async function identityOf(s) {
        if (cfg.identityMode === 'vcpps-url') return { kind: 'url' };
        const id = await s.identity;
        const aged = now() - s.createdAt > cfg.sessionMaxAgeMs;
        if (id.ok && !aged) return { kind: 'token', id };
        const code = id.ok ? 'SESSION_EXPIRED' : id.code;
        // keycloak-prefer refuses only a token that is wrong (signature/issuer/azp). An expired token
        // (oauth2-proxy could not refresh) or no token keeps today's vcpps-url trust, with a log line.
        if (code === 'AUTH_INVALID' || cfg.identityMode === 'keycloak') {
            idLog(s, 'refused ' + code + (id.why ? ' (' + id.why + ')' : '') + ' mode=' + cfg.identityMode);
            if (code === 'AUTH_REQUIRED') throw fail(code, 'Please log in (no access token on this connection)');
            if (code === 'AUTH_UNAVAILABLE') throw fail(code, 'Login could not be checked - try again later');
            if (code === 'AUTH_INVALID') throw fail(code, 'Login not valid');
            throw fail('TOKEN_EXPIRED', 'Login expired - reload the page');
        }
        idLog(s, 'fallback=vcpps-url reason=' + code + (id.why ? ' (' + id.why + ')' : ''));
        return { kind: 'url', reason: code };
    }

    /* ---- vcpps scope (read-only lookup) ---- */
    const scopeCache = new Map();
    function tenantOf(p) {
        const t = clean(p.tenantId);
        if (FILTER.test(t)) return t;
        const c = clean(p.companyId);
        if (FILTER.test(c) && c.toUpperCase() !== 'N/A') return c;
        const u = clean(p.userId);
        return FILTER.test('owner:' + u) && u ? 'owner:' + u : '';
    }
    const idStr = (v) => (v && typeof v === 'object' && typeof v.toHexString === 'function' ? v.toHexString() : clean(v));
    async function scopeDoc(vcppsId, fresh) {
        if (!FILTER.test(vcppsId)) throw fail('SCOPE_REQUIRED', 'vcppsId missing or invalid');
        const hit = scopeCache.get(vcppsId);
        if (!fresh && hit && now() - hit.at < SCOPE_CACHE_MS) return hit.value;
        const docs = await (await col(cfg.vcppsCollection))
            .find({ 'payload.vcppsId': vcppsId }, { projection: { _id: 1, 'payload.userId': 1, 'payload.tenantId': 1, 'payload.companyId': 1, 'payload.vcppsId': 1 } })
            .limit(2).toArray();
        if (!docs.length) throw fail('SCOPE_NOT_FOUND', 'vCPPS not found');
        if (docs.length > 1) throw fail('SCOPE_AMBIGUOUS', 'More than one document has this vcppsId; refusing');
        const p = docs[0].payload || {};
        const value = { _id: docs[0]._id, vcppsId, ownerId: clean(p.userId), tenantId: tenantOf(p), rawTenantId: idStr(p.tenantId), companyId: idStr(p.companyId) };
        if (!FILTER.test(value.tenantId)) throw fail('SCOPE_TENANT_MISSING', 'vCPPS has no usable tenant/company/owner');
        scopeCache.set(vcppsId, { at: now(), value });
        while (scopeCache.size > 1024) scopeCache.delete(scopeCache.keys().next().value);
        return value;
    }
    async function fullDoc(actor) {
        const scope = await scopeDoc(actor.vcppsId, true);
        if (scope.tenantId !== actor.tenantId) throw fail('SCOPE_MISMATCH', 'tenant changed');
        const doc = await (await col(cfg.vcppsCollection)).findOne({ _id: scope._id, 'payload.vcppsId': actor.vcppsId }, { projection: { 'payload.data': 1 } });
        if (!doc) throw fail('SCOPE_NOT_FOUND', 'vCPPS not found');
        return { scope, data: isObj(doc.payload && doc.payload.data) ? doc.payload.data : {} };
    }

    /* ---- subscription tenant role (read-only, same Mongo as the dashboard) ---- */
    // Slide 14 matrix, same as dashboard/server/subscription/services/tenantPermissions.js.
    const ROLE_WRITE = new Set(['tenant_admin', 'simulation_admin', 'simulation_user']);
    const ROLE_DELETE = new Set(['tenant_admin', 'simulation_admin']);
    const ROLE_VIEW = new Set([...ROLE_WRITE, 'dashboard_viewer', 'read_only_user']);
    const TENANT_BLOCKED = new Set(['Suspended', 'Cancelled', 'Expired', 'Rejected']);
    const MEMBER_BLOCKED = new Set(['Suspended', 'Deactivated', 'Locked']);
    const roleCache = new Map();
    let objectIdCtor;
    function idVariants(v) {
        const out = [v];
        if (!/^[0-9a-fA-F]{24}$/.test(v)) return out;
        if (objectIdCtor === undefined) {
            objectIdCtor = opts.ObjectId || null;
            if (!objectIdCtor && !opts.db) { try { objectIdCtor = loadMongo().ObjectId || null; } catch (e) { objectIdCtor = null; } }
        }
        if (objectIdCtor) { try { out.push(new objectIdCtor(v)); } catch (e) { /* string only */ } }
        return out;
    }
    // Returns { role } (role may be null = no role info). Throws FORBIDDEN only for a
    // suspended/cancelled tenant or a suspended/locked membership. Any lookup error = no role info.
    async function tenantRole(scope, id, s) {
        const key = id.sub + '|' + scope.vcppsId;
        const hit = roleCache.get(key);
        if (hit && now() - hit.at < SCOPE_CACHE_MS) { if (hit.err) throw hit.err; return hit.value; }
        let value = { role: null }, err = null;
        try {
            const or = [{ keycloakUserId: id.sub }];
            if (id.email) or.push({ userEmail: { $in: [...new Set([id.email, id.email.toLowerCase()])] } });
            const users = await (await col(cfg.membersCollection))
                .find({ $or: or }, { projection: { tenantId: 1, companyId: 1, role: 1, status: 1 } }).limit(50).toArray();
            const tq = [];
            if (scope.rawTenantId) tq.push({ _id: { $in: idVariants(scope.rawTenantId) } });
            if (scope.companyId && scope.companyId.toUpperCase() !== 'N/A') tq.push({ companyId: { $in: idVariants(scope.companyId) } });
            const tenants = tq.length ? await (await col(cfg.tenantsCollection))
                .find({ $or: tq }, { projection: { _id: 1, companyId: 1, lifecycleStatus: 1 } }).limit(5).toArray() : [];
            const tenant = tenants.find((t) => scope.rawTenantId && idStr(t._id) === scope.rawTenantId) || tenants[0] || null;
            const rel = users.filter((m) => (tenant && idStr(m.tenantId) === idStr(tenant._id)) ||
                (scope.rawTenantId && idStr(m.tenantId) === scope.rawTenantId) ||
                (scope.companyId && idStr(m.companyId) === scope.companyId));
            if (!tenant) idLog(s, 'no_subscription_record company=' + (scope.companyId || '-'));
            if (tenant && TENANT_BLOCKED.has(tenant.lifecycleStatus)) {
                err = fail('FORBIDDEN', 'Subscription is ' + tenant.lifecycleStatus + ' - access refused');
            } else {
                const active = rel.find((m) => m.status === 'Active');
                const blocked = rel.find((m) => MEMBER_BLOCKED.has(m.status));
                if (active) value = { role: clean(active.role) || null };
                else if (blocked) err = fail('FORBIDDEN', 'Your membership is ' + blocked.status + ' - access refused');
            }
        } catch (e) {
            idLog(s, 'role lookup failed (' + ((e && e.code) || 'error') + ') - treated as no role info');
            return value; // not cached: try again next time
        }
        roleCache.set(key, { at: now(), value, err });
        while (roleCache.size > 4096) roleCache.delete(roleCache.keys().next().value);
        if (err) { idLog(s, 'refused ' + err.message); throw err; }
        return value;
    }

    /* ---- one decision for every caller (CP05/CP06 hooks and the PLC Logic auth gate) ---- */
    async function decide(s, vcppsId) {
        const ident = await identityOf(s);
        const scope = await scopeDoc(vcppsId);
        if (ident.kind === 'token') {
            const id = ident.id;
            const isSuper = id.roles.has(cfg.roles.superAdmin);
            const owner = !!scope.ownerId && scope.ownerId === id.sub;
            if (isSuper && (cfg.superAnyVcpps || owner)) {
                return { scope, userId: id.sub, username: id.username, source: 'token', perm: 'super_admin', can: { read: true, commit: true, del: cfg.allowDelete } };
            }
            if (!owner) throw fail('FORBIDDEN', 'You do not own this vCPPS');
            const { role } = await tenantRole(scope, id, s);
            if (role) {
                if (!ROLE_VIEW.has(role)) { idLog(s, 'refused role=' + role); throw fail('FORBIDDEN', 'Your role (' + role + ') cannot open simulations'); }
                return { scope, userId: id.sub, username: id.username, source: 'token', perm: 'role:' + role, can: { read: true, commit: ROLE_WRITE.has(role), del: cfg.allowDelete && ROLE_DELETE.has(role) } };
            }
            idLog(s, 'perm=legacy_owner (no tenant role) user=' + id.sub);
            return { scope, userId: id.sub, username: id.username, source: 'token', perm: 'legacy_owner', can: { read: true, commit: true, del: cfg.allowDelete } };
        }
        // vcpps-url: same trust as the existing get-vcpps / submit-logic flows
        // (owner userId + vcppsId from the page URL), checked against the stored vCPPS owner.
        if (!FILTER.test(s.urlUserId) || s.urlUserId.toUpperCase() === 'N/A') throw fail('AUTH_REQUIRED', 'userId missing in page URL');
        if (!scope.ownerId || scope.ownerId !== s.urlUserId) throw fail('FORBIDDEN', 'This vCPPS does not belong to the userId in the URL');
        return { scope, userId: s.urlUserId, username: s.urlUserId, source: 'vcpps-url', perm: 'legacy_owner', can: { read: true, commit: true, del: cfg.allowDelete } };
    }

    /* ---- actor from a uibuilder message ---- */
    async function actorFromMsg(msg) {
        guard();
        const s = sessionOf(msg);
        if (!s) throw fail('AUTH_REQUIRED', 'No verified session');
        if (!FILTER.test(s.clientId)) throw fail('AUTH_REQUIRED', 'uibuilder clientId missing');
        const d = await decide(s, s.vcppsId);
        if (!d.can.read) throw fail('FORBIDDEN', 'No read access');
        const permissions = [PERM.importRead, PERM.engineRead];
        if (d.can.commit) permissions.push(PERM.importCommit);
        if (d.can.del) permissions.push(PERM.importDelete);
        return { tenantId: d.scope.tenantId, vcppsId: d.scope.vcppsId, userId: d.userId, username: d.username, clientId: s.clientId, permissions };
    }
    /* ---- CP12.2 Startup Configuration (CP01/CP10): server-verified administrator ---- */
    // Docs: MAREK_CP10_INSTALL_CONFIG_TEST_ROLLBACK.md "taaibNextgenResolveAdminActor: existing
    // Keycloak/server-verified admin identity hook; no URL-derived identity".
    // Same session and decide() as every other caller. verified=true ONLY when this socket carries
    // a Keycloak access token checked against JWKS; the keycloak-prefer vcpps-url fallback (no
    // token, or the 1 h socket session aged out) is never an admin identity. role is decide()'s
    // perm ('super_admin' | 'role:<tenant role>' | 'legacy_owner'); the CP01 service itself
    // only accepts 'super_admin' and 'role:tenant_admin'. Nothing here grants new permissions.
    const STARTUP_ADMIN_PERMS = new Set(['super_admin', 'role:tenant_admin']);
    async function adminActorFromMsg(msg) {
        guard();
        const s = sessionOf(msg);
        if (!s) throw fail('AUTH_REQUIRED', 'No verified session');
        if (!FILTER.test(s.clientId)) throw fail('AUTH_REQUIRED', 'uibuilder clientId missing');
        const d = await decide(s, s.vcppsId);
        if (!d.can.read) throw fail('FORBIDDEN', 'No read access');
        const verified = d.source === 'token';
        if (!verified) idLog(s, 'startup-config: not a verified Keycloak session (source=' + d.source + ') - admin refused');
        else if (!STARTUP_ADMIN_PERMS.has(d.perm)) idLog(s, 'startup-config: refused perm=' + d.perm + ' user=' + d.userId);
        const permissions = [PERM.importRead, PERM.engineRead];
        if (d.can.commit) permissions.push(PERM.importCommit);
        if (d.can.del) permissions.push(PERM.importDelete);
        return {
            tenantId: d.scope.tenantId, vcppsId: d.scope.vcppsId, userId: d.userId, username: d.username, clientId: s.clientId,
            role: d.perm, verified, identitySource: d.source, permissions
        };
    }
    // For the "TAAIB auth gate" function node in front of PLC Logic Router.
    // op: 'read' | 'commit'. Never throws. { ok:true, bypass } means "behave as before".
    async function authorize(msg, op, vcppsId) {
        try {
            if (cfg.disabled) return { ok: true, bypass: 'HOOKS_DISABLED' };
            const s = sessionOf(msg);
            if (!s) {
                if (cfg.identityMode === 'keycloak') return { ok: false, code: 'AUTH_REQUIRED', message: 'No verified session - reload the page' };
                return { ok: true, bypass: 'NO_SESSION' };
            }
            const want = clean(vcppsId) || s.vcppsId;
            if (!FILTER.test(want) && cfg.identityMode !== 'keycloak') return { ok: true, bypass: 'NO_VCPPS' };
            const d = await decide(s, want);
            const allowed = op === 'commit' ? d.can.commit : op === 'delete' ? d.can.del : d.can.read;
            if (!allowed) {
                idLog(s, 'refused op=' + op + ' perm=' + d.perm);
                return { ok: false, code: 'FORBIDDEN', message: 'Your role cannot ' + (op === 'commit' ? 'change' : op) + ' this simulation' };
            }
            return {
                ok: true, op, vcppsId: d.scope.vcppsId, ownerId: d.scope.ownerId, companyId: d.scope.companyId, tenantId: d.scope.rawTenantId,
                userId: d.userId, source: d.source, perm: d.perm
            };
        } catch (e) {
            return { ok: false, code: (e && e.code) || 'ERROR', message: (e && e.code && e.message) || 'Access check failed' };
        }
    }
    function trustedTarget(msg) {
        const s = sessionOf(msg);
        return s && FILTER.test(s.clientId) ? s.clientId : null;
    }
    const has = (actor, p) => !!actor && Array.isArray(actor.permissions) && actor.permissions.includes(p);

    /* ---- append-only audit log ---- */
    async function audit(kind, actor, details, status) {
        const _id = kind.toLowerCase() + '-' + crypto.randomUUID();
        await (await col(COL.audit)).insertOne({
            _id, kind, status: status || 'recorded', at: new Date(now()),
            tenantId: actor && actor.tenantId, vcppsId: actor && actor.vcppsId, userId: actor && actor.userId,
            details: details === undefined ? null : JSON.parse(JSON.stringify(details))
        });
        return _id;
    }
    const markAudit = async (id, set) => {
        if (!id) return;
        try { await (await col(COL.audit)).updateOne({ _id: id }, { $set: set }); } catch (e) { if (log.warn) log.warn('[taaib] audit update failed: ' + e.message); }
    };

    /* ---- CP05 drafts live in their own collection (the vcpps document is never written by CP05) ---- */
    const draftKey = (a) => a.tenantId + '\u0000' + a.vcppsId;
    function emptyDraft() {
        return intakeLib().stageRows({ worksheets: { README: [] }, source: 'taaib-host-empty', format: 'json' });
    }
    async function loadDraft(actor) {
        const row = await (await col(COL.drafts)).findOne({ _id: draftKey(actor) });
        if (!row) return { revision: 'd0', draft: emptyDraft(), audit: [] };
        const draft = ungz(row.draftGz);
        if (!isObj(draft) || draft.draftHash !== row.draftHash) throw fail('DRAFT_CORRUPT', 'Stored draft failed integrity check');
        return { revision: row.revision, draft, audit: ungz(row.auditGz) || [] };
    }
    async function asBuiltFor(actor) {
        const { scope, data } = await fullDoc(actor);
        return { scope, data, scaffold: buildScaffold(data) };
    }

    const settings = {};
    settings.taaibAddendumResolveActor = (transport) => actorFromMsg(transport);
    settings.taaibAddendumTrustedUiTarget = (msg) => trustedTarget(msg);
    settings.taaibNextgenResolveAdminActor = (msg) => adminActorFromMsg(msg);
    // Durable candidate store for the CP01 Startup Configuration panel (taaibWp08Foundation.store).
    // Candidate-only: inactive typed aliases with a revision check (compare-and-swap) and an
    // audit row. It never touches the vcpps document, flows, PLC, AAS or production.
    // Off switch: TAAIB_STARTUP_STORE=off (the panel then reports CP122_STORE_NOT_MAPPED).
    if (env.TAAIB_STARTUP_STORE !== 'off') {
        const startupKey = (scope) => {
            const t = clean(scope && scope.tenantId), v = clean(scope && scope.vcppsId);
            if (!FILTER.test(t) || !FILTER.test(v)) throw fail('SCOPE_REQUIRED', 'Verified tenant/vCPPS scope required');
            return { _id: t + '\u0000' + v, tenantId: t, vcppsId: v };
        };
        settings.taaibNextgenStartupStore = Object.freeze({
            async read(scope) {
                guard();
                const k = startupKey(scope);
                const row = await (await col(COL.startup)).findOne({ _id: k._id });
                if (!row) return { revision: 0, candidate: {} };
                return { revision: Number.isSafeInteger(row.revision) ? row.revision : 0, candidate: isObj(row.candidate) ? row.candidate : {}, status: row.status || 'CANDIDATE_ONLY' };
            },
            async casCandidate(scope, expectedRevision, doc) {
                guard();
                const k = startupKey(scope);
                if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) throw fail('CAS_INVALID', 'Expected revision required');
                if (!isObj(doc) || !isObj(doc.candidate)) throw fail('CAS_INVALID', 'Candidate object required');
                const next = expectedRevision + 1;
                const set = {
                    tenantId: k.tenantId, vcppsId: k.vcppsId, revision: next, status: 'CANDIDATE_ONLY',
                    candidate: JSON.parse(JSON.stringify(doc.candidate)), updatedAt: new Date(now()), updatedBy: clean(doc.updatedBy)
                };
                const c = await col(COL.startup);
                if (expectedRevision === 0) {
                    try { await c.insertOne(Object.assign({ _id: k._id }, set)); } catch (e) {
                        if (e && e.code === 11000) return { applied: false, revision: expectedRevision };
                        throw e;
                    }
                    return { applied: true, revision: next };
                }
                const r = await c.updateOne({ _id: k._id, revision: expectedRevision }, { $set: set });
                return r && r.matchedCount === 1 ? { applied: true, revision: next } : { applied: false, revision: expectedRevision };
            },
            async audit(entry) {
                guard();
                const e = isObj(entry) ? entry : {};
                const k = startupKey(e.scope);
                await audit('STARTUP_CONFIG', { tenantId: k.tenantId, vcppsId: k.vcppsId, userId: clean(e.actor) }, {
                    operation: clean(e.operation), revision: Number.isSafeInteger(e.revision) ? e.revision : null,
                    changedKeys: Array.isArray(e.changedKeys) ? e.changedKeys.map(clean).slice(0, 100) : undefined,
                    probeCount: Number.isSafeInteger(e.probeCount) ? e.probeCount : undefined
                });
                return true;
            }
        });
    }
    settings.taaibAddendumResolveAsBuilt = async (actor) => {
        guard();
        const { scaffold } = await asBuiltFor(actor);
        const cats = Object.assign({}, scaffold); delete cats.scaffoldRevision;
        return Object.assign({ tenantId: actor.tenantId, vcppsId: actor.vcppsId, revision: scaffold.scaffoldRevision }, cats);
    };
    settings.taaibAddendumReadCurrentDraft = async (actor) => {
        guard();
        const { revision, draft } = await loadDraft(actor);
        return Object.assign({}, draft, { revision });
    };
    settings.taaibAddendumApprovedRuleMappings = async (actor) => {
        guard();
        const rows = await (await col(COL.mappings)).find({ tenantId: actor.tenantId, vcppsId: actor.vcppsId, approved: true, revoked: { $ne: true }, kind: { $ne: 'priority-label' } }).limit(20000).toArray();
        const out = {};
        for (const r of rows) {
            const id = clean(r.ruleId);
            if (!id || id === '__proto__' || id === 'constructor' || id === 'prototype') continue;
            out[id] = { approved: true, approvedBy: clean(r.approvedBy), sourceHash: clean(r.sourceHash), ast: r.ast };
        }
        return out;
    };
    /* ---- CP12.2 Rule review (Addendum 2 PLC rules): engineer proposal + independent approval ---- */
    // Docs: CP12_FINAL_STOP_SHIP_AND_GATES.md (no Excel narrative-to-code guess; unapproved mappings
    // are stop-ship), MAREK_WP03_GUIDED_DASHBOARD.md ("approve named thresholds/PLC/BP/AMBP mappings
    // with engineering reviewer"; "narrative PLC rules remain blocked until typed and independently
    // reviewed"), WP03_REVISED_ACCEPTANCE.md item 6 (row hash independently approved).
    // Records live in taaib_rule_mappings, one document per rule (or priority label) and vCPPS:
    //   status PROPOSED -> APPROVED | REJECTED, revision compare-and-swap, proposer != approver,
    //   sourceHash = SHA-256 of the exact workbook row. Only approved=true rows are read by
    //   taaibAddendumApprovedRuleMappings (unchanged contract) and taaibAddendumCompilerTyping.
    // Nothing here writes the vcpps document, flows, PLC, AAS or runtime state, and nothing activates.
    // Off switch: TAAIB_RULE_REVIEW=off (preview and wizard then behave exactly as before).
    if (env.TAAIB_RULE_REVIEW !== 'off') {
        const REVIEW_PERMS = new Set(String(env.TAAIB_RULE_REVIEW_ROLES || 'super_admin,role:tenant_admin').split(',').map((x) => x.trim()).filter(Boolean));
        const RULE_ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/;
        const BAD_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
        const okLabel = (l) => typeof l === 'string' && l.length > 0 && l.length <= 32 && !BAD_KEYS.has(l);
        const mapKey = (r, kind, key) => kind + '\u0000' + r.tenantId + '\u0000' + r.vcppsId + '\u0000' + key;
        const pub = (row) => row && {
            status: row.status, revision: row.revision, sourceHash: row.sourceHash, ast: row.ast, assetTypes: row.assetTypes, value: row.value,
            proposedBy: row.proposedBy, approvedBy: row.approvedBy, decidedBy: row.decidedBy, note: row.note, decisionNote: row.decisionNote
        };
        settings.taaibAddendumCompilerTyping = async (actor) => {
            guard();
            const rows = await (await col(COL.mappings)).find({ tenantId: actor.tenantId, vcppsId: actor.vcppsId, approved: true, revoked: { $ne: true } }).limit(20000).toArray();
            const actuators = {}, conflicts = {}, priorities = {};
            for (const r of rows) {
                if (r.kind === 'priority-label') { if (okLabel(r.label) && Number.isSafeInteger(r.value)) priorities[r.label] = r.value; continue; }
                if (!isObj(r.assetTypes)) continue;
                for (const [id, t] of Object.entries(r.assetTypes)) {
                    if (!RULE_ID.test(id) || BAD_KEYS.has(id) || !isObj(t)) continue;
                    const prev = actuators[id];
                    if (prev && stable(prev) !== stable(t)) conflicts[id] = true; else actuators[id] = t;
                }
            }
            for (const id of Object.keys(conflicts)) delete actuators[id];
            return { actuators, priorities, conflicts: Object.keys(conflicts) };
        };
        const reviewAudit = (r, op, details) => audit('RULE_MAPPING', r, Object.assign({ op }, details), 'pending');
        settings.taaibAddendumRuleReview = Object.freeze({
            // Same verified identity as Startup Configuration; only verified Keycloak sessions with a
            // reviewer role (default: platform super admin, tenant admin of this vCPPS) may review.
            async resolveReviewer(msg) {
                const a = await adminActorFromMsg(msg);
                if (!a.verified) throw fail('FORBIDDEN', 'Rule review needs a Keycloak-verified session: log in again or reload the page');
                if (!REVIEW_PERMS.has(a.role)) {
                    const s = sessionOf(msg); if (s) idLog(s, 'rule-review: refused perm=' + a.role + ' user=' + a.userId);
                    throw fail('FORBIDDEN', 'Only an engineering reviewer (platform super admin or tenant admin of this vCPPS) can review rules');
                }
                return Object.assign({}, a, { canReview: true });
            },
            async read(r, q) {
                guard();
                const ids = [];
                for (const id of (q && Array.isArray(q.ruleIds) ? q.ruleIds : []).slice(0, 5000)) if (RULE_ID.test(id) && !BAD_KEYS.has(id)) ids.push(mapKey(r, 'rule', id));
                for (const l of (q && Array.isArray(q.labels) ? q.labels : []).slice(0, 100)) if (okLabel(l)) ids.push(mapKey(r, 'priority-label', l));
                const out = { rules: {}, priorities: {} };
                if (!ids.length) return out;
                const rows = await (await col(COL.mappings)).find({ _id: { $in: ids }, tenantId: r.tenantId, vcppsId: r.vcppsId }).limit(10000).toArray();
                for (const row of rows) {
                    if (row.kind === 'priority-label') out.priorities[row.label] = pub(row);
                    else if (row.ruleId) out.rules[row.ruleId] = pub(row);
                }
                return out;
            },
            async propose(r, p) {
                guard();
                const isPrio = p && p.kind === 'priority';
                const key = isPrio ? p.label : p && p.ruleId;
                if (isPrio ? !okLabel(key) : !(RULE_ID.test(key || '') && !BAD_KEYS.has(key))) throw fail('INVALID_KEY', 'Invalid rule or label');
                if (!Number.isSafeInteger(p.expectedRevision) || p.expectedRevision < 0) throw fail('CAS_INVALID', 'Expected revision required');
                const _id = mapKey(r, isPrio ? 'priority-label' : 'rule', key);
                const next = p.expectedRevision + 1, at = new Date(now());
                const set = {
                    tenantId: r.tenantId, vcppsId: r.vcppsId, kind: isPrio ? 'priority-label' : 'rule', revision: next, status: 'PROPOSED',
                    approved: false, revoked: false, approvedBy: '', approvedAt: null, decidedBy: '', decidedAt: null, decisionNote: '',
                    proposedBy: r.userId, proposedByName: clean(r.username), proposedAt: at, note: clean(p.note).slice(0, 500)
                };
                if (isPrio) Object.assign(set, { label: key, value: p.value });
                else Object.assign(set, { ruleId: key, plcId: clean(p.plcId), sourceHash: clean(p.sourceHash), ast: JSON.parse(JSON.stringify(p.ast)), assetTypes: JSON.parse(JSON.stringify(p.assetTypes || {})) });
                const auditId = await reviewAudit(r, 'propose', { kind: set.kind, key, sourceHash: set.sourceHash || null, revision: next, requestId: p.requestId });
                try {
                    const c = await col(COL.mappings);
                    if (p.expectedRevision === 0) {
                        try { await c.insertOne(Object.assign({ _id }, set)); } catch (e) {
                            if (e && e.code === 11000) throw fail('CONCURRENT_CHANGE', 'Someone else proposed first - reload the list');
                            throw e;
                        }
                    } else {
                        const u = await c.updateOne({ _id, revision: p.expectedRevision }, { $set: set });
                        if (!u || u.matchedCount !== 1) throw fail('CONCURRENT_CHANGE', 'The record changed - reload the list');
                    }
                    await markAudit(auditId, { status: 'committed' });
                    return { revision: next, auditId };
                } catch (e) { await markAudit(auditId, { status: 'rejected', error: e.code || 'ERROR' }); throw e; }
            },
            async decide(r, d) {
                guard();
                const isPrio = d && d.kind === 'priority';
                const key = isPrio ? d.label : d && d.ruleId;
                if (isPrio ? !okLabel(key) : !(RULE_ID.test(key || '') && !BAD_KEYS.has(key))) throw fail('INVALID_KEY', 'Invalid rule or label');
                if (!['approve', 'reject'].includes(d.decision)) throw fail('INVALID_DECISION', 'approve or reject');
                const _id = mapKey(r, isPrio ? 'priority-label' : 'rule', key);
                const c = await col(COL.mappings);
                const cur = await c.findOne({ _id });
                if (!cur || cur.status !== 'PROPOSED' || cur.revision !== d.expectedRevision) throw fail('CONCURRENT_CHANGE', 'No open proposal at this revision - reload the list');
                // Independent review: the approver/rejecter must not be the author of the proposal.
                if (cur.proposedBy === r.userId) throw fail('INDEPENDENT_REVIEW_REQUIRED', 'The author of a proposal cannot approve or reject it; another reviewer must decide');
                if (!isPrio && cur.sourceHash !== clean(d.sourceHash)) throw fail('STALE_SOURCE', 'The workbook row changed after the proposal; a new proposal is required');
                const approve = d.decision === 'approve', next = cur.revision + 1, at = new Date(now());
                const set = {
                    revision: next, status: approve ? 'APPROVED' : 'REJECTED', approved: approve,
                    approvedBy: approve ? r.userId : '', approvedByName: approve ? clean(r.username) : '', approvedAt: approve ? at : null,
                    decidedBy: r.userId, decidedAt: at, decisionNote: clean(d.note).slice(0, 500)
                };
                const auditId = await reviewAudit(r, approve ? 'approve' : 'reject', { kind: cur.kind, key, sourceHash: cur.sourceHash || null, revision: next, proposedBy: cur.proposedBy, requestId: d.requestId });
                try {
                    const u = await c.updateOne({ _id, revision: d.expectedRevision, status: 'PROPOSED' }, { $set: set });
                    if (!u || u.matchedCount !== 1) throw fail('CONCURRENT_CHANGE', 'The record changed - reload the list');
                    await markAudit(auditId, { status: 'committed' });
                    return { revision: next, status: set.status, auditId };
                } catch (e) { await markAudit(auditId, { status: 'rejected', error: e.code || 'ERROR' }); throw e; }
            }
        });
    }
    settings.taaibAddendumVerifyReviewAcknowledgement = async (actor, info) => {
        guard();
        if (!has(actor, PERM.importCommit)) return false;
        if (!info || typeof info.fingerprint !== 'string' || !info.fingerprint) return false;
        await audit('ADDENDUM2_REVIEW_ACK', actor, { fingerprint: info.fingerprint, selectedSheets: info.selectedSheets, mergeMode: info.mergeMode, requestId: info.requestId });
        return true;
    };
    settings.taaibAddendumVerifyDestructiveApproval = async (actor, info) => {
        guard();
        if (!cfg.allowDelete || !has(actor, PERM.importDelete)) return false;
        if (!info || !Array.isArray(info.proposedDeletions) || !info.proposedDeletions.length) return false;
        await audit('ADDENDUM2_DELETE_APPROVAL', actor, { fingerprint: info.fingerprint, baseHash: info.baseHash, scaffoldRevision: info.scaffoldRevision, deletions: info.proposedDeletions.length, requestId: info.requestId });
        return true;
    };

    let commitAdapter = null;
    settings.taaibAddendumCommitAtomic = async (payload) => {
        guard();
        if (!commitAdapter) {
            const { createAtomicCommitAdapter } = atomicLib();
            commitAdapter = createAtomicCommitAdapter({
                async getCurrentDocument(actor) {
                    const { scaffold } = await asBuiltFor(actor);
                    const d = await loadDraft(actor);
                    return { tenantId: actor.tenantId, vcppsId: actor.vcppsId, revision: d.revision, scaffoldRevision: scaffold.scaffoldRevision,
                        data: { smartManufacturingAddendum2: d.draft, smartManufacturingAddendum2Audit: d.audit } };
                },
                async buildAuditId(actor, a) {
                    return audit('ADDENDUM2_COMMIT', actor, { correlationId: a && a.correlationId, sourceHash: a && a.sourceHash }, 'pending');
                },
                async compareAndSwapDocument({ actor, expectedRevision, expectedScaffoldRevision, expectedBaseHash, updatedDocument, audit: auditEntry }) {
                    const auditId = auditEntry && auditEntry.auditId;
                    try {
                        const { scaffold } = await asBuiltFor(actor);
                        if (scaffold.scaffoldRevision !== expectedScaffoldRevision) throw fail('SCAFFOLD_CHANGED', 'Plant structure changed - run preview again');
                        const draft = updatedDocument && updatedDocument.data && updatedDocument.data.smartManufacturingAddendum2;
                        if (!isObj(draft) || draft.status !== 'staged-only' || !/^[a-f0-9]{64}$/.test(draft.draftHash || '')) throw fail('DRAFT_INVALID', 'Draft invalid');
                        const m = /^d(\d+)$/.exec(String(expectedRevision));
                        if (!m) throw fail('CONCURRENT_CHANGE', 'Unknown draft revision');
                        const newRevision = 'd' + (Number(m[1]) + 1);
                        const cleanDraft = Object.assign({}, draft); delete cleanDraft.revision;
                        const hist = (updatedDocument.data.smartManufacturingAddendum2Audit || []).slice(-20)
                            .map((e) => (isObj(e) && Array.isArray(e.changes) && e.changes.length > 2000 ? Object.assign({}, e, { changes: e.changes.slice(0, 2000), changesTruncated: true }) : e));
                        const set = { tenantId: actor.tenantId, vcppsId: actor.vcppsId, revision: newRevision, draftHash: draft.draftHash,
                            draftGz: gz(cleanDraft), auditGz: gz(hist), updatedAt: new Date(now()), updatedBy: actor.userId, lastAuditId: auditId };
                        const c = await col(COL.drafts);
                        if (expectedRevision === 'd0') {
                            try { await c.insertOne(Object.assign({ _id: draftKey(actor) }, set)); } catch (e) {
                                if (e && e.code === 11000) throw fail('CONCURRENT_CHANGE', 'Someone else saved first - run preview again');
                                throw e;
                            }
                        } else {
                            const r = await c.updateOne({ _id: draftKey(actor), revision: expectedRevision, draftHash: expectedBaseHash }, { $set: set });
                            if (r.matchedCount !== 1) throw fail('CONCURRENT_CHANGE', 'Someone else saved first - run preview again');
                        }
                        await markAudit(auditId, { status: 'committed', newRevision, draftHash: draft.draftHash });
                        return { applied: true, newRevision, auditPersisted: true };
                    } catch (e) {
                        await markAudit(auditId, { status: 'rejected', error: e.code || 'ERROR' });
                        throw e;
                    }
                }
            });
        }
        return commitAdapter(payload);
    };

    /* ---- CP06 ---- */
    const epochs = new Map();
    settings.taaibGroup2VerifySnapshot = async (msg) => {
        guard();
        if (!msg || msg._taaibReadOnlyTap !== true || !isObj(msg.payload)) throw fail('SNAPSHOT_UNTRUSTED', 'Not from the read-only tap');
        if (msg._socketId !== undefined || msg._client !== undefined) throw fail('SNAPSHOT_UNTRUSTED', 'Browser messages are not snapshots');
        const vcppsId = clean((msg.ctx && msg.ctx.vcppsId) || msg.payload.vcppsId);
        const scope = await scopeDoc(vcppsId);
        const claimed = clean(msg.payload.tenantId);
        if (claimed && claimed !== scope.tenantId) throw fail('SNAPSHOT_TENANT_MISMATCH', 'tenant mismatch');
        const p = msg.payload;
        const num = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : null);
        let scan = num(p.group2State && p.group2State.scan);
        if (scan === null) scan = num(p.group2OperationalState && p.group2OperationalState.scan);
        if (scan === null) scan = 0;
        const e = epochs.get(vcppsId) || { n: 0, last: -Infinity };
        if (scan < e.last) e.n += 1; // simulation restarted -> new run epoch
        e.last = scan;
        epochs.delete(vcppsId); epochs.set(vcppsId, e);
        while (epochs.size > 1024) epochs.delete(epochs.keys().next().value);
        return { tenantId: scope.tenantId, vcppsId, runEpoch: BOOT + ':' + vcppsId + '#' + e.n };
    };
    const BOOT = crypto.randomBytes(6).toString('hex');
    settings.taaibGroup2ResolveActor = (msg) => actorFromMsg(msg);
    settings.taaibGroup2TrustedUiTarget = (msg, actor) => {
        const t = trustedTarget(msg);
        return t && actor && t === actor.clientId ? t : null;
    };
    settings.taaibGroup2ValidateCurrent = async (actor) => {
        guard();
        const { data, scaffold } = await asBuiltFor(actor);
        const ex = isObj(data.group2ExecutionPack) ? data.group2ExecutionPack : null;
        const op = isObj(data.group2OperationalPack) ? data.group2OperationalPack : null;
        const configHash = clean(data.group2ConfigHash) || null;
        const errors = [];
        if (!ex) errors.push('NO_EXECUTION_PACK');
        if (ex && ex.configHash !== configHash) errors.push('CONFIG_HASH_MISMATCH');
        if (configHash && clean(data.group2ScaffoldRevision) !== scaffold.scaffoldRevision) errors.push('SCAFFOLD_CHANGED_SINCE_PROMOTION');
        const bindings = [];
        for (const kind of ['sensors', 'actuators']) {
            const src = ex && isObj(ex.bindings) && Array.isArray(ex.bindings[kind]) ? ex.bindings[kind] : [];
            for (const b of src.slice(0, Math.max(0, 200 - bindings.length))) if (isObj(b)) bindings.push({ kind, id: clean(b.id), processAreaId: clean(b.pa || b.processAreaId), machine: clean(b.machine), key: clean(b.key) });
        }
        return {
            tenantId: actor.tenantId, vcppsId: actor.vcppsId, configHash,
            validation: { ok: errors.length === 0, errors, executionEnabled: !!(ex && ex.enabled === true), operationalEnabled: !!(op && op.enabled === true), scaffoldRevision: scaffold.scaffoldRevision },
            bindings: { total: bindings.length, items: bindings }
        };
    };
    settings.taaibGroup2Audit = async (entry) => { guard(); await audit('GROUP2_UI', entry && entry.actor, { operation: entry && entry.operation, result: entry && entry.result }); return true; };
    // taaibGroup2UiControl / taaibGroup2Replay: intentionally NOT provided -> controls and replay stay disabled.

    /* ---- CP07 canonical-promotion host callbacks (no node uses them; Group 2 stays disabled) ---- */
    function group2Stamp(data) {
        const ex = data.group2ExecutionPack, op = data.group2OperationalPack;
        return sha256({ h: data.group2ConfigHash || null, s: data.group2ScaffoldRevision || null, e: !!(ex && ex.enabled === true), o: !!(op && op.enabled === true), n: Array.isArray(data.group2PromotionEvidence) ? data.group2PromotionEvidence.length : 0 }).slice(0, 16);
    }
    async function readDocument(actor) {
        guard();
        const { data, scaffold } = await asBuiltFor(actor);
        const d = await loadDraft(actor);
        const draft = Object.assign({}, d.draft); delete draft.revision;
        const out = { processAreas: stripRuntime(data.processAreas || {}), plcs: stripRuntime(data.plcs || null), smartManufacturingAddendum2: draft };
        for (const k of GROUP2_FIELDS) if (data[k] !== undefined) out[k] = data[k];
        return { tenantId: actor.tenantId, vcppsId: actor.vcppsId, revision: d.revision + ':' + group2Stamp(data), scaffoldRevision: scaffold.scaffoldRevision, data: out };
    }
    async function resolveApprovedInputs(actor, q) {
        guard();
        q = q || {};
        const row = await (await col(COL.approvals)).find({ tenantId: actor.tenantId, vcppsId: actor.vcppsId, status: 'approved', draftHash: q.draftHash, documentRevision: q.documentRevision })
            .sort({ createdAt: -1 }).limit(1).next();
        if (!row) throw fail('NO_APPROVED_INPUTS', 'No engineer approval stored for this exact draft/revision');
        const inputs = ungz(row.inputsGz);
        const doc = await readDocument(actor);
        return { engineConfig: inputs.engineConfig, bindings: inputs.bindings, machineModels: inputs.machineModels, seed: inputs.seed || {},
            review: inputs.review, hostConfig: Object.assign({}, isObj(inputs.hostConfigExtra) ? inputs.hostConfigExtra : {}, { processAreas: doc.data.processAreas }) };
    }
    async function promotionAudit(evidence) {
        guard();
        return audit('GROUP2_PROMOTION', { tenantId: evidence && evidence.tenantId, vcppsId: evidence && evidence.vcppsId, userId: evidence && evidence.userId }, evidence, 'pending');
    }
    async function compareAndSwap({ actor, expectedRevision, expectedScaffoldRevision, expectedDraftHash, updatedDocument, auditId }) {
        guard();
        try {
            const cur = await readDocument(actor);
            if (cur.revision !== expectedRevision) throw fail('CONCURRENT_CHANGE', 'Document changed');
            if (cur.scaffoldRevision !== expectedScaffoldRevision) throw fail('SCAFFOLD_CHANGED', 'Plant structure changed');
            if (cur.data.smartManufacturingAddendum2.draftHash !== expectedDraftHash) throw fail('CONCURRENT_CHANGE', 'Draft changed');
            const u = updatedDocument && updatedDocument.data;
            if (!isObj(u) || !isObj(u.group2ExecutionPack) || !isObj(u.group2OperationalPack)) throw fail('PROMOTION_INVALID', 'Packs missing');
            if (u.group2ExecutionPack.enabled !== false || u.group2OperationalPack.enabled !== false) throw fail('PROMOTION_INVALID', 'Promotion must stay disabled');
            const { scope, data } = await fullDoc(actor);
            if (group2Stamp(data) !== String(expectedRevision).split(':')[1]) throw fail('CONCURRENT_CHANGE', 'Group 2 fields changed');
            const filter = { _id: scope._id, 'payload.vcppsId': actor.vcppsId, 'payload.data.group2ConfigHash': data.group2ConfigHash === undefined ? { $exists: false } : data.group2ConfigHash };
            const set = {};
            for (const k of GROUP2_FIELDS) if (u[k] !== undefined) set['payload.data.' + k] = u[k];
            // Never write enabled:true from here.
            if (set['payload.data.group2ExecutionPack']) set['payload.data.group2ExecutionPack'] = Object.assign({}, set['payload.data.group2ExecutionPack'], { enabled: false });
            if (set['payload.data.group2OperationalPack']) set['payload.data.group2OperationalPack'] = Object.assign({}, set['payload.data.group2OperationalPack'], { enabled: false });
            const r = await (await col(cfg.vcppsCollection)).updateOne(filter, { $set: set });
            if (r.matchedCount !== 1) throw fail('CONCURRENT_CHANGE', 'Document changed during promotion');
            const after = await readDocument(actor);
            await markAudit(auditId, { status: 'committed', newRevision: after.revision });
            return { applied: true, auditPersisted: true, newRevision: after.revision };
        } catch (e) {
            await markAudit(auditId, { status: 'rejected', error: e.code || 'ERROR' });
            throw e;
        }
    }
    settings.taaibCanonicalPromotionHooks = { resolveActor: (t) => actorFromMsg(t), readDocument, resolveApprovedInputs, audit: promotionAudit, compareAndSwap };

    /* ---- uibuilder hooks: verified session + unicast replies ---- */
    const routes = new Map();
    const routeKey = (clientId, kind, id) => clientId + '\u0000' + kind + '\u0000' + id;
    function requestKey(msg) {
        if (msg.topic === 'taaib-addendum2-request') { const id = isObj(msg.payload) ? msg.payload.requestId : null; return typeof id === 'string' && REQUEST_ID.test(id) ? ['a2', id] : null; }
        if (msg.topic === 'taaib.engine.ui.request') { const id = msg.correlationId; return typeof id === 'string' && FILTER.test(id) ? ['eng', id] : null; }
        return null;
    }
    function replyKey(msg) {
        if (msg.topic === 'taaib-addendum2-response') return ['a2', isObj(msg.payload) ? msg.payload.requestId : null];
        if (msg.topic === 'taaib.engine.reply') return ['eng', msg.correlationId];
        return null;
    }
    /** Returns the socket.id of the tab that sent the matching request (once), or null. */
    function taaibUnicast(msg) {
        if (!isObj(msg)) return null;
        const k = replyKey(msg);
        if (!k) return null;
        const cid = isObj(msg._uib) ? msg._uib.clientId : null;
        if (typeof cid !== 'string' || typeof k[1] !== 'string' || !cid || !k[1]) return null;
        const key = routeKey(cid, k[0], k[1]);
        const r = routes.get(key);
        routes.delete(key);
        return r && r.exp > now() ? r.socketId : null;
    }
    let uibSockets = null;
    function uibSocketsSingleton() {
        if (opts.uibSockets) return opts.uibSockets;
        if (uibSockets) return uibSockets;
        // Use the exact instance uibuilder itself loaded (no second copy).
        for (const k of Object.keys(require.cache)) {
            if (/node-red-contrib-uibuilder[\\/]nodes[\\/]libs[\\/]socket\.c?js$/.test(k)) { uibSockets = require.cache[k].exports; break; }
        }
        return uibSockets;
    }
    function neutralize(msg) {
        for (const k of Object.keys(msg)) delete msg[k];
        // Harmless for every client: index.js ignores engine replies without a pending correlationId.
        msg.topic = 'taaib.engine.reply';
        msg.payload = null;
    }
    const uibuilderHooks = {
        clientDetails({ client, socket, node } = {}) {
            try {
                if (!client || !socket || !node || !cfg.uibUrls.has(node.url)) return;
                const s = bySocket.get(socket) || createSession(socket);
                client._client = Object.assign({}, isObj(client._client) ? client._client : {}, { taaib: { ticket: s.ticket } });
            } catch (e) { if (log.warn) log.warn('[taaib] clientDetails hook: ' + e.message); }
        },
        msgReceived({ msg, node } = {}) {
            try {
                if (!msg || !node || !cfg.uibUrls.has(node.url)) return true;
                const k = requestKey(msg);
                if (!k) return true;
                const s = sessionOf(msg);
                if (!s || !FILTER.test(s.clientId)) return true;
                const key = routeKey(s.clientId, k[0], k[1]);
                const prev = routes.get(key);
                if (prev && prev.exp > now() && prev.socketId !== s.socketId) return true; // first one wins
                routes.set(key, { socketId: s.socketId, exp: now() + ROUTE_TTL_MS });
                while (routes.size > MAX_ROUTES) routes.delete(routes.keys().next().value);
            } catch (e) { if (log.warn) log.warn('[taaib] msgReceived hook: ' + e.message); }
            return true;
        },
        // uibuilder reads msg._socketId BEFORE this hook runs, so a CP05/CP06 reply
        // without _socketId would be broadcast. We deliver it to the one requesting
        // socket ourselves and empty the original, so the broadcast carries nothing.
        msgSending({ msg, node } = {}) {
            try {
                if (!isObj(msg) || !node || !cfg.uibUrls.has(node.url)) return true;
                if (!replyKey(msg)) return true;
                if (msg._socketId !== undefined && msg._socketId !== null && msg._socketId !== '') return true; // already unicast (guard node)
                const target = taaibUnicast(msg);
                const copy = target ? JSON.parse(JSON.stringify(msg)) : null;
                neutralize(msg);
                if (!copy) return true;
                delete copy._uib;
                const sockets = uibSocketsSingleton();
                const ns = sockets && typeof sockets.getNs === 'function' ? sockets.getNs(node.url) : null;
                if (!ns) { if (log.warn) log.warn('[taaib] uibuilder namespace not found - reply dropped'); return true; }
                ns.to(target).emit('uiBuilder', copy);
            } catch (e) {
                try { neutralize(msg); } catch (x) { /* ignore */ }
                if (log.warn) log.warn('[taaib] msgSending hook: ' + e.message);
            }
            return true;
        }
    };

    const taaibAuth = Object.freeze({ authorize });
    return { settings, uibuilderHooks, taaibUnicast, taaibAuth, internals: { cfg, buildScaffold, stripRuntime, tenantOf, sessionOf, routes, actorFromMsg, adminActorFromMsg, createSession } };
}

try {
    const taaibHooks = createTaaibHostHooks();
    for (const k of Object.keys(taaibHooks.settings)) {
        if (module.exports[k] === undefined) module.exports[k] = taaibHooks.settings[k];
    }
    module.exports.uibuilder = module.exports.uibuilder || {};
    if (!module.exports.uibuilder.hooks) module.exports.uibuilder.hooks = taaibHooks.uibuilderHooks;
    module.exports.functionGlobalContext = module.exports.functionGlobalContext || {};
    if (module.exports.functionGlobalContext.taaibUnicast === undefined) module.exports.functionGlobalContext.taaibUnicast = taaibHooks.taaibUnicast;
    if (module.exports.functionGlobalContext.taaibAuth === undefined) module.exports.functionGlobalContext.taaibAuth = taaibHooks.taaibAuth;
    console.log('[taaib] host hooks registered (identity mode: ' + taaibHooks.internals.cfg.identityMode +
        ', mongo: ' + (taaibHooks.internals.cfg.mongoUri ? 'configured' : 'NOT configured - requests will be refused') + ')');
} catch (e) {
    console.error('[taaib] host hooks NOT registered: ' + (e && e.message));
}
// ==== end TAAIB host hooks ====

require("./cp122/settings-hooks.candidate.js")(module.exports);
