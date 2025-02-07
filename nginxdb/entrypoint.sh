#!/bin/sh

if [ -n "$BASE_PATH" ]; then
    echo "====================="
    echo "BASE_PATH: $BASE_PATH"
    echo "====================="

    envsubst '${BASE_PATH}' < /etc/nginx/nginx.conf.template > /etc/nginx/nginx.conf
    
    echo "nginx configuration:"
    echo "-------------------------------"
    cat /etc/nginx/nginx.conf
    echo
    echo "-------------------------------"

    echo "Updating config.json and index.html with BASE_PATH..."

    jq '.basePath = env.BASE_PATH' /usr/src/app/dist/config.json > /tmp/config.json && mv /tmp/config.json /usr/src/app/dist/config.json
    sed -i "s|<base href=\"/\">|<base href=\"$BASE_PATH/\">|g" /usr/src/app/dist/index.html

    echo "Update complete."
else
    echo "BASE_PATH not set. Using default nginx configuration."

    BASE_PATH="" envsubst '${BASE_PATH}' < /etc/nginx/nginx.conf.template > /etc/nginx/nginx.conf

    echo "nginx configuration:"
    echo "-------------------------------"
    cat /etc/nginx/nginx.conf
    echo
    echo "-------------------------------"

    echo "Using default config.json and index.html."
fi

# Start Nginx
exec nginx -g 'daemon off;'