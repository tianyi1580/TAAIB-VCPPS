# Base image
FROM node:18

# Set working directory
WORKDIR /usr/src/app

# Copy only the package files first
COPY package*.json ./

# Install dependencies
RUN npm install

# Copy everything else
COPY . .

# Expose port
EXPOSE 4000

# Start the app
CMD ["npm", "start"]
