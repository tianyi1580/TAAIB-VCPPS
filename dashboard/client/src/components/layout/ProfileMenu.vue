<script setup lang="ts">
import { ref, watch, nextTick, onBeforeUnmount } from 'vue'
import { RouterLink } from 'vue-router'
import {
  Menu,
  MenuButton,
  MenuItem,
  MenuItems,
} from '@headlessui/vue'
import { UserCircleIcon } from '@heroicons/vue/24/outline'

defineProps<{
  isLoggingOut?: boolean
}>()

const emit = defineEmits<{ logout: [] }>()

const anchorRef = ref<HTMLElement | null>(null)
const menuOpen = ref(false)
const menuStyle = ref<{ top: string; left: string; width: string }>({
  top: '0px',
  left: '0px',
  width: '12rem',
})

const MENU_WIDTH_PX = 192

function reposition() {
  const el = anchorRef.value
  if (!el) return
  const rect = el.getBoundingClientRect()
  const left = Math.min(
    Math.max(8, rect.right - MENU_WIDTH_PX),
    window.innerWidth - MENU_WIDTH_PX - 8,
  )
  menuStyle.value = {
    top: `${rect.bottom + 8}px`,
    left: `${left}px`,
    width: `${MENU_WIDTH_PX}px`,
  }
}

function bindRepositionListeners() {
  window.addEventListener('scroll', reposition, true)
  window.addEventListener('resize', reposition)
}

function unbindRepositionListeners() {
  window.removeEventListener('scroll', reposition, true)
  window.removeEventListener('resize', reposition)
}

watch(menuOpen, (open) => {
  if (open) {
    nextTick(() => {
      reposition()
      bindRepositionListeners()
    })
  } else {
    unbindRepositionListeners()
  }
})

onBeforeUnmount(unbindRepositionListeners)
</script>

<template>
  <Menu as="div" v-slot="{ open }" class="relative inline-flex">
    <span v-show="false">{{ (menuOpen = open) }}</span>
    <span ref="anchorRef" class="inline-flex">
      <MenuButton
        type="button"
        class="flex items-center rounded-lg p-2 text-gray-300 transition-colors hover:bg-[#9d6843] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#ECBE41]"
        aria-label="Open profile menu"
        @click="reposition"
      >
        <UserCircleIcon class="h-8 w-8" />
      </MenuButton>
    </span>

    <Teleport to="body">
      <transition
        enter-active-class="transition duration-100 ease-out"
        enter-from-class="transform scale-95 opacity-0"
        enter-to-class="transform scale-100 opacity-100"
        leave-active-class="transition duration-75 ease-in"
        leave-from-class="transform scale-100 opacity-100"
        leave-to-class="transform scale-95 opacity-0"
      >
        <MenuItems
          v-show="open"
          class="profile-menu-portal fixed z-[9999] origin-top-right rounded-lg bg-[#2B2623] py-1 shadow-2xl ring-1 ring-black/40 border border-[#9d6843]/40 focus:outline-none"
          :style="menuStyle"
        >
          <MenuItem v-slot="{ active, close }">
            <RouterLink
              to="/assets-administration-shell"
              class="block px-4 py-2.5 text-sm text-gray-100"
              :class="active ? 'bg-[#9d6843] text-white' : ''"
              @click="close"
            >
              View Profile
            </RouterLink>
          </MenuItem>
          <MenuItem v-slot="{ active }">
            <button
              type="button"
              class="block w-full px-4 py-2.5 text-left text-sm text-gray-100"
              :class="active ? 'bg-[#9d6843] text-white' : 'hover:bg-[#9d6843]/80'"
              :disabled="isLoggingOut"
              @click="emit('logout')"
            >
              {{ isLoggingOut ? 'Logging out…' : 'Logout' }}
            </button>
          </MenuItem>
        </MenuItems>
      </transition>
    </Teleport>
  </Menu>
</template>
