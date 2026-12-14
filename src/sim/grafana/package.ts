/** The grafana .deb (from the Grafana APT repository): files, unit and postinst note. Strings only (core-safe). */

export const GRAFANA_INI = `##################### Grafana Configuration Example #####################
#
# Everything has defaults so you only need to uncomment things you want to
# change

# possible values : production, development
;app_mode = production

#################################### Paths ####################################
[paths]
# Path to where grafana can store temp files, sessions, and the sqlite3 db (if that is used)
;data = /var/lib/grafana

# Directory where grafana can store logs
;logs = /var/log/grafana

# folder that contains provisioning config files that grafana will apply on startup and while running.
;provisioning = /etc/grafana/provisioning

#################################### Server ####################################
[server]
# Protocol (http, https, h2, socket)
;protocol = http

# The ip address to bind to, empty will bind to all interfaces
;http_addr =

# The http port to use
;http_port = 3000

# The public facing domain name used to access grafana from a browser
;domain = localhost

#################################### Security ####################################
[security]
# default admin user, created on startup
;admin_user = admin

# default admin password, can be changed before first start of grafana, or in profile settings
;admin_password = admin

#################################### Anonymous Auth ######################
[auth.anonymous]
# enable anonymous access
;enabled = false

# specify role for unauthenticated users
;org_role = Viewer

#################################### SMTP / Emailing ##########################
[smtp]
;enabled = false
;host = localhost:25
;user =
# If the password contains # or ; you have to wrap it with triple quotes. Ex """#password;"""
;password =
;skip_verify = false
;from_address = admin@grafana.localhost
;from_name = Grafana

#################################### Auth ####################################
[auth]
# Set to true to disable (hide) the login form, useful if you use OAuth, defaults to false
;disable_login_form = false
`;

const SAMPLE_DATASOURCES = `# Configuration file version
apiVersion: 1

# List of data sources to insert/update depending on what's available in the database.
#datasources:
#  - name: Prometheus
#    type: prometheus
#    access: proxy
#    url: http://localhost:9090
#    isDefault: true
#    # Allow users to edit this data source from the UI.
#    editable: false
`;

const SAMPLE_DASHBOARDS = `apiVersion: 1

#providers:
#  - name: 'default'
#    folder: ''
#    type: file
#    disableDeletion: false
#    allowUiUpdates: false
#    options:
#      path: /var/lib/grafana/dashboards
`;

export const GRAFANA_FILES: Record<string, string> = {
  '/etc/grafana/grafana.ini': GRAFANA_INI,
  '/etc/grafana/provisioning/datasources/sample.yaml': SAMPLE_DATASOURCES,
  '/etc/grafana/provisioning/dashboards/sample.yaml': SAMPLE_DASHBOARDS,
  '/etc/grafana/provisioning/alerting/.keep': '',
  '/etc/grafana/provisioning/plugins/.keep': '',
  '/etc/default/grafana-server': 'GRAFANA_USER=grafana\nGRAFANA_GROUP=grafana\nGRAFANA_HOME=/usr/share/grafana\nLOG_DIR=/var/log/grafana\nDATA_DIR=/var/lib/grafana\nCONF_DIR=/etc/grafana\nCONF_FILE=/etc/grafana/grafana.ini\nPROVISIONING_CFG_DIR=/etc/grafana/provisioning\n',
  '/var/lib/grafana/.keep': '',
  '/var/log/grafana/.keep': '',
};

export const GRAFANA_UNIT = `[Unit]
Description=Grafana instance
Documentation=http://docs.grafana.org
Wants=network-online.target
After=network-online.target
After=postgresql.service mariadb.service mysql.service influxdb.service

[Service]
EnvironmentFile=/etc/default/grafana-server
User=grafana
Group=grafana
Type=simple
Restart=on-failure
WorkingDirectory=/usr/share/grafana
RuntimeDirectory=grafana
ExecStart=/usr/sbin/grafana-server --config=\${CONF_FILE} --pidfile=/run/grafana/grafana-server.pid cfg:default.paths.logs=\${LOG_DIR} cfg:default.paths.data=\${DATA_DIR} cfg:default.paths.provisioning=\${PROVISIONING_CFG_DIR}

[Install]
WantedBy=multi-user.target
`;

export const GRAFANA_POSTINST = [
  '### NOT starting on installation, please execute the following statements to configure grafana to start automatically using systemd',
  ' sudo /bin/systemctl daemon-reload',
  ' sudo /bin/systemctl enable grafana-server',
  '### You can start grafana-server by executing',
  ' sudo /bin/systemctl start grafana-server',
];
