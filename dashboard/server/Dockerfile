# Base image
FROM node:18

# Create app directory
WORKDIR /usr/src/app

# Copy package files and install
COPY package*.json ./
RUN npm install

# Copy source files
COPY . .

# Expose port
EXPOSE 4000

# Start the app
CMD ["npm", "start"]
