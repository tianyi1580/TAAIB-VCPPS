FROM quay.io/keycloak/keycloak:26.5.3

USER root
COPY themes/ /opt/keycloak/themes/
RUN chown -R 1000:1000 /opt/keycloak/themes/

USER 1000
