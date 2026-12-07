<script setup lang="ts">
import { onMounted, ref, watch } from 'vue';

const storageKey = 'uninet-developer-hub-onboarding-v1';
const tasks = [
  { id: 'tools', label: 'Installed Git, Node.js and MongoDB' },
  { id: 'config', label: 'Configured the local API environment' },
  { id: 'seed', label: 'Seeded synthetic academic data' },
  { id: 'login', label: 'Signed in and opened Transcript' },
];
const completed = ref<string[]>([]);

onMounted(() => {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) ?? '[]');
    if (Array.isArray(saved)) {
      completed.value = tasks.filter(({ id }) => saved.includes(id)).map(({ id }) => id);
    }
  } catch {
    // The checklist remains usable when browser storage is unavailable.
  }
});

watch(completed, (values) => {
  try {
    localStorage.setItem(storageKey, JSON.stringify(values));
  } catch {
    // Keep the current session's selections when saving is unavailable.
  }
});
</script>

<template>
  <fieldset class="checklist">
    <legend>Onboarding checklist</legend>
    <div class="progress">
      <span aria-live="polite">{{ completed.length }} of {{ tasks.length }} complete</span>
      <progress aria-label="Onboarding progress" :value="completed.length" :max="tasks.length" />
    </div>
    <label v-for="task in tasks" :key="task.id">
      <input v-model="completed" type="checkbox" :value="task.id" />
      {{ task.label }}
    </label>
  </fieldset>
</template>

<style scoped>
.checklist {
  display: grid;
  gap: 0.65rem;
  padding: 1rem;
  border: 1px solid var(--vp-c-divider);
  border-radius: 8px;
  background: var(--vp-c-bg-soft);
}

legend {
  padding: 0 0.4rem;
  font-weight: 600;
}

.progress {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem 1rem;
}

progress {
  max-width: 100%;
  accent-color: var(--vp-c-brand-1);
}

label {
  display: flex;
  align-items: baseline;
  gap: 0.6rem;
  cursor: pointer;
}

input[type="checkbox"] {
  appearance: auto;
  flex: none;
}
</style>
