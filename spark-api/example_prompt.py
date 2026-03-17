# Example: How to send a prompt to spark-api

import requests

url = "http://localhost:8090/v1/chat/completions"  # Change to your spark-api host if needed
payload = {"messages": "write a poem about summer"}

response = requests.post(url, json=payload)
print(response.json())
