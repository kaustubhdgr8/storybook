import { defineComponent } from 'vue';

const Spacer = defineComponent({
  props: { size: Number },
});

/** A spacer that is exported below its declaration. */
export default Spacer;
