<script lang="ts">
import { defineComponent } from 'vue';

/** Docs on the declaration are not the component's. */
const Switch = defineComponent({
  props: { label: String },
});

/** A switch that is exported below its declaration. */
export default Switch;
</script>

<template>
  <button>{{ label }}</button>
</template>
