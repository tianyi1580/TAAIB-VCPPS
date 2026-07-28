<template>
  <div class="min-h-screen cards p-6">
    <div class="max-w-7xl mx-auto">
      <div class="bg-black-card rounded-lg shadow-lg p-6 flex justify-center items-center">
        <div class="w-full max-w-2xl">
          <h2 class="text-center text-white text-2xl font-semibold mb-6">Registration</h2>

          <form class="space-y-5">
            <!-- Company Info -->
            <div>
              <label class="form-label">Company Name*</label>
              <input
                  v-model="formData.companyName"
                  type="text"
                  placeholder="Enter company name"
                  class="input"
                  :class="{ 'border-red-500': errors.companyName }"
              />
              <p v-if="errors.companyName" class="text-red-500 text-sm mt-1">
                {{ errors.companyName }}
              </p>
            </div>

            <div>
              <label class="form-label">Company Address (Line 1)</label>
              <input v-model="formData.addressLine1" type="text" placeholder="Address Line 1" class="input" />
            </div>
            <div>
              <label class="form-label">Company Address (Line 2)</label>
              <input v-model="formData.addressLine2" type="text" placeholder="Address Line 2" class="input" />
            </div>

            <!-- Country and State -->
            <div class="flex gap-4">
              <div class="w-1/2">
                <label class="form-label">Country</label>
                <select v-model="selectedCountry" @change="handleCountryChange" class="input">
                  <option value="" disabled>Select Country</option>
                  <option v-for="country in countries" :key="country.isoCode" :value="country.isoCode">
                    {{ country.name }}
                  </option>
                </select>
              </div>

              <div class="w-1/2">
                <label class="form-label">State / Province</label>
                <select v-model="selectedState" @change="handleStateChange" class="input">
                  <option value="" disabled>Select State</option>
                  <option v-for="state in states" :key="state.isoCode" :value="state.name">
                    {{ state.name }}
                  </option>
                </select>
              </div>
            </div>

            <!-- City, Zip, Phone -->
            <div class="flex gap-4">
              <div class="w-1/3">
                <label class="form-label">City</label>
                <div v-if="!showCustomCityInput">
                  <select v-model="selectedCity" @change="handleCityChange" class="input">
                    <option value="">Select City</option>
                    <option v-for="city in cities" :key="city.name" :value="city.name">
                      {{ city.name }}
                    </option>
                    <option value="__custom">Other</option>
                  </select>
                </div>
                <div v-else>
                  <input
                      v-model="formData.city"
                      type="text"
                      placeholder="Enter custom city"
                      class="input"
                  />
                  <button
                      type="button"
                      class="text-sm text-orange-400 mt-1 underline"
                      @click="toggleBackToCityDropdown"
                  >
                    Choose from list
                  </button>
                </div>
              </div>

              <div class="w-1/3">
                <label class="form-label">Zip Code</label>
                <input v-model="formData.zipCode" type="text" placeholder="Zip Code" class="input" />
              </div>

              <div class="w-1/3">
                <label class="form-label">Telephone Number</label>
                <input v-model="formData.phone" type="text" placeholder="Phone" class="input" />
              </div>
            </div>

            <!-- Web Address -->
            <div>
              <label class="form-label">Web Address</label>
              <input v-model="formData.website" type="text" placeholder="https://..." class="input" />
            </div>

            <!-- Notes -->
            <div>
              <label class="form-label">Notes</label>
              <textarea
                  v-model="formData.notes"
                  rows="4"
                  placeholder="Enter notes here..."
                  class="input resize-none"
              ></textarea>
            </div>

            <!-- Submit -->
            <div class="pt-6 flex justify-center">
              <button
                  @click.prevent="handleSubmit"
                  class="btn cursor-pointer btn-primary group px-4 py-2 rounded-md text-white flex items-center justify-center"
              >
                <div>Register</div>
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { inject, ref } from 'vue'
import { Country, State, City } from 'country-state-city'
import axios from 'axios'
import { useRouter } from 'vue-router'
import { useToast } from "vue-toast-notification"

const $toast = useToast()
const router = useRouter()
const keycloak = inject("$keycloak") as any

const countries = ref(Country.getAllCountries())
const states = ref<any[]>([])
const cities = ref<any[]>([])

const selectedCountry = ref('')
const selectedState = ref('')
const selectedCity = ref('')
const showCustomCityInput = ref(false)

const errors = ref({
  companyName: '',
})

const formData = ref({
  companyName: '',
  addressLine1: '',
  addressLine2: '',
  country: '',
  state: '',
  city: '',
  zipCode: '',
  phone: '',
  website: '',
  notes: ''
})
// When country changes
const handleCountryChange = () => {
  states.value = State.getStatesOfCountry(selectedCountry.value)
  formData.value.country = selectedCountry.value
  selectedState.value = ''
  selectedCity.value = ''
  cities.value = []
  formData.value.state = ''
  formData.value.city = ''
  showCustomCityInput.value = false
}

// When state changes
const handleStateChange = () => {
  formData.value.state = selectedState.value
  const stateObj = State.getStatesOfCountry(selectedCountry.value).find(
      (state) => state.name === selectedState.value
  )
  if (stateObj) {
    cities.value = City.getCitiesOfState(selectedCountry.value, stateObj.isoCode)
  } else {
    cities.value = []
  }
  selectedCity.value = ''
  formData.value.city = ''
  showCustomCityInput.value = false
}

// When city is selected or "Other"
const handleCityChange = (e: Event) => {
  const val = (e.target as HTMLSelectElement).value
  if (val === '__custom') {
    showCustomCityInput.value = true
    formData.value.city = ''
  } else {
    formData.value.city = val
  }
}

// Toggle back to city dropdown
const toggleBackToCityDropdown = () => {
  showCustomCityInput.value = false
  selectedCity.value = ''
  formData.value.city = ''
}

// Submit handler
const handleSubmit = async () => {
  formData.value.state = selectedState.value
  errors.value.companyName = ''

  if (!formData.value.companyName.trim()) {
    errors.value.companyName = 'Company Name is required'
    return
  }

  const userID = keycloak.tokenParsed?.sub
  const userName = keycloak.tokenParsed?.name
  const userEmail = keycloak.tokenParsed.email
  const useruserName = keycloak.tokenParsed.preferred_username

  try {
    const params: any = {
      ...formData.value,
      userID,
      userName,
      userEmail,
      useruserName
    }

    const res = await axios.post('https://client.tiemac.com/api/saveuser', params, {
      headers: { Authorization: `Bearer ${keycloak.token}` },
    })
    console.log('✅ Form submitted successfully:', res.data)

    $toast.success("User registered successfully.", {
      duration: 5000,
      dismissible: true,
    })

    if (res.data.company) {
      localStorage.setItem("firstLogin", "false")
      localStorage.setItem("companyID", res.data.company._id)
      localStorage.setItem("companyName", res.data.company.company_name)
      router.go(0)
    }
  } catch (error) {
    console.error('❌ Error submitting form:', error)
    alert('Form submission failed.')
  }
}
</script>

<style scoped>
.input {
  width: 100%;
  padding: 0.5rem 0 0.5rem 1rem;
  border-radius: 0.375rem;
  background: rgb(31 41 55);
  color: rgb(255 255 255);
  border: 1px solid rgb(55 65 81);
  outline: none;
}

.input:focus {
  box-shadow: 0 0 0 2px rgb(249 115 22 / 0.5);
}

.form-label {
  display: block;
  margin-bottom: 0.25rem;
  font-size: 0.875rem;
  font-weight: 500;
  color: rgb(209 213 219);
}
</style>
