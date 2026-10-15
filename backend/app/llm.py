import requests
import json
import urllib3

# This line hides the "InsecureRequestWarning" if you set verify=False below
urllib3.disable_warnings(urllib3.exceptions.InsecureRequestWarning)

import os

# API Configuration
URL = os.getenv("LLM_API_URL", "https://llm-api.tiemac.com/v1/chat/completions")
TOKEN = os.getenv("LLM_API_TOKEN", "")

def test_llm_api(prompt):
    headers = {
        "Authorization": f"Bearer {TOKEN}",
        "Content-Type": "application/json"
    }

    # Payload matching the specific format in your screenshot
    data = {
        "messages": [
            {"role": "user", "content": prompt}
        ]
    }

    try:
        # Note: Set verify=False if you still get the "revocation check" error
        response = requests.post(
            URL, 
            headers=headers, 
            json=data, 
            verify=True  
        )
        
        # Check if the request was successful
        response.raise_for_status()
        
        # Print the result
        print("--- API Response ---")
        print(json.dumps(response.json(), indent=4))

    except requests.exceptions.RequestException as e:
        print(f"An error occurred: {e}")

if __name__ == "__main__":
    user_prompt = "test how are you feeling today"
    test_llm_api(user_prompt)